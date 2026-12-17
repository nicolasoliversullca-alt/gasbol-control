-- =====================================================================
-- GasBol Control · 11 · FACTURAS ENTREGADAS AL PROGRAMA DEL GOBIERNO
-- Pegar una sola vez en Supabase → SQL Editor (después del 10).
-- Se puede volver a ejecutar sin problema.
--
--   · Cada factura que se entrega al programa: N° de factura, fecha y monto,
--     con las órdenes que cubre (y foto o PDF opcional).
--   · El pago del programa se sigue registrando como siempre (por órdenes):
--     la factura pasa sola a "Pago parcial" o "Pagada" según lo cobrado.
--   · Nada se borra: una factura con error se anula con motivo (auditoría).
-- =====================================================================

create table if not exists public.programa_facturas (
  id               uuid primary key default gen_random_uuid(),
  numero_factura   text not null,
  fecha            date not null default public.hoy_bo(),
  monto            numeric(12,2) not null check (monto > 0),
  sucursal_id      uuid references public.sucursales(id),
  observaciones    text,
  comprobante      text,
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text
);
create unique index if not exists uq_programa_factura_numero on public.programa_facturas(upper(btrim(numero_factura))) where not anulado;

-- Cada orden enviada al programa puede ir en una factura (vigente)
alter table public.programa_cobros add column if not exists factura_id uuid references public.programa_facturas(id);
create index if not exists idx_programa_cobros_factura on public.programa_cobros(factura_id);

drop trigger if exists trg_auditoria on public.programa_facturas;
create trigger trg_auditoria after insert or update or delete on public.programa_facturas
  for each row execute function public.registrar_auditoria();

alter table public.programa_facturas enable row level security;
drop policy if exists pf_leer on public.programa_facturas;
create policy pf_leer on public.programa_facturas for select to authenticated
  using (public.puede('programa') and (public.es_socio() or sucursal_id is null or sucursal_id = public.mi_sucursal()));
-- se crean y anulan solo con las funciones de abajo

-- ---------------------------------------------------------------------
-- Registrar una factura entregada al programa
-- p = {numero, fecha, monto, observaciones, comprobante, cobros:[id de cobro]}
-- ---------------------------------------------------------------------
create or replace function public.registrar_factura_programa(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare fid uuid; f date; m numeric; nro text; c public.programa_cobros; ids uuid[]; sucs uuid[];
begin
  if not public.puede('programa','editar') then raise exception 'No tienes permiso para registrar facturas del programa'; end if;
  nro := btrim(coalesce(p->>'numero',''));
  if nro = '' then raise exception 'Escribe el N° de factura'; end if;
  f := coalesce(nullif(p->>'fecha','')::date, public.hoy_bo());
  if f > public.hoy_bo() then raise exception 'La fecha de la factura no puede ser futura'; end if;
  m := nullif(p->>'monto','')::numeric;
  if m is null or m <= 0 then raise exception 'El monto de la factura debe ser mayor a 0'; end if;
  if exists (select 1 from public.programa_facturas where upper(btrim(numero_factura)) = upper(nro) and not anulado) then
    raise exception 'La factura N° % ya está registrada', nro;
  end if;
  select coalesce(array_agg(x::uuid), '{}') into ids from jsonb_array_elements_text(coalesce(p->'cobros','[]')) x;
  if cardinality(ids) = 0 then raise exception 'Marca las órdenes que van en esta factura'; end if;
  for c in select * from public.programa_cobros where id = any(ids) for update loop
    if c.estado not in ('enviado','observado') then raise exception 'Una de las órdenes ya no está por cobrar'; end if;
    if c.factura_id is not null and exists (select 1 from public.programa_facturas where id = c.factura_id and not anulado) then
      raise exception 'Una de las órdenes ya está en otra factura';
    end if;
    if not public.es_socio() and c.sucursal_id <> public.mi_sucursal() then raise exception 'Una de las órdenes es de otra sucursal'; end if;
  end loop;
  if (select count(*) from public.programa_cobros where id = any(ids)) <> cardinality(ids) then raise exception 'Una de las órdenes no existe'; end if;
  select array_agg(distinct sucursal_id) into sucs from public.programa_cobros where id = any(ids);
  insert into public.programa_facturas (numero_factura, fecha, monto, sucursal_id, observaciones, comprobante)
  values (nro, f, m, case when cardinality(sucs) = 1 then sucs[1] end,
          nullif(btrim(p->>'observaciones'),''), nullif(p->>'comprobante',''))
  returning id into fid;
  update public.programa_cobros set factura_id = fid where id = any(ids);
  return fid;
end $$;

-- ---------------------------------------------------------------------
-- Anular una factura registrada por error (sus órdenes quedan libres)
-- ---------------------------------------------------------------------
create or replace function public.anular_factura_programa(p_factura uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare fa public.programa_facturas;
begin
  if not public.puede('programa','editar') then raise exception 'No tienes permiso'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  select * into fa from public.programa_facturas where id = p_factura for update;
  if fa.id is null or fa.anulado then raise exception 'Factura no encontrada'; end if;
  if not public.es_socio() and fa.sucursal_id is distinct from public.mi_sucursal() then raise exception 'La factura es de otra sucursal'; end if;
  if exists (select 1 from public.programa_cobros where factura_id = fa.id and estado = 'pagado') then
    raise exception 'El programa ya pagó órdenes de esta factura: primero anula ese pago (Pagos recibidos)';
  end if;
  update public.programa_cobros set factura_id = null where factura_id = fa.id;
  update public.programa_facturas set anulado = true, motivo_anulacion = p_motivo where id = fa.id;
end $$;

-- ---------------------------------------------------------------------
-- Lista de facturas con lo cobrado y su estado
-- ---------------------------------------------------------------------
drop function if exists public.programa_facturas_lista(uuid);
create or replace function public.programa_facturas_lista(p_sucursal uuid default null)
returns table (id uuid, numero_factura text, fecha date, monto numeric, sucursal_id uuid, sucursal text,
               observaciones text, comprobante text, anulado boolean, motivo_anulacion text, creado timestamptz,
               ordenes int, ordenes_texto text, ordenes_monto numeric, cobrado numeric, pendientes int,
               estado text, dias int, fecha_ultimo_pago date, cobros uuid[], pagos uuid[])
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
begin
  if not public.puede('programa') then raise exception 'No tienes acceso al programa'; end if;
  return query
  select fa.id, fa.numero_factura, fa.fecha, fa.monto, fa.sucursal_id, coalesce(s.nombre, 'Varias'),
         fa.observaciones, fa.comprobante, fa.anulado, fa.motivo_anulacion, fa.creado,
         coalesce(x.n, 0)::int, x.texto, coalesce(x.debe, 0), coalesce(x.cobrado, 0), coalesce(x.pend, 0)::int,
         case when fa.anulado then 'anulada'
              when coalesce(x.n,0) > 0 and coalesce(x.pend,0) = 0 then 'pagada'
              when coalesce(x.cobrado,0) > 0 then 'parcial'
              else 'pendiente' end,
         (coalesce(case when coalesce(x.n,0) > 0 and coalesce(x.pend,0) = 0 then x.ult end, public.hoy_bo()) - fa.fecha)::int,
         x.ult, coalesce(x.ids, '{}'), coalesce(x.pagos, '{}')
    from public.programa_facturas fa
    left join public.sucursales s on s.id = fa.sucursal_id
    left join lateral (
      select count(*) n,
             string_agg('N° ' || o.numero || coalesce(' ' || v.placa, ''), ', ' order by o.numero) texto,
             sum(c.monto) debe,
             sum(case when c.estado = 'pagado' then c.monto_pagado else 0 end) cobrado,
             count(*) filter (where c.estado <> 'pagado') pend,
             max(c.fecha_pago) ult,
             array_agg(c.id) ids,
             array_remove(array_agg(distinct c.pago_id), null) pagos
        from public.programa_cobros c
        join public.ordenes o on o.id = c.orden_id
        left join public.vehiculos v on v.id = o.vehiculo_id
       where c.factura_id = fa.id and c.estado <> 'anulado'
    ) x on true
   where (suc is null or fa.sucursal_id is null or fa.sucursal_id = suc)
   order by fa.anulado, fa.fecha desc, fa.creado desc;
end $$;

grant execute on function public.registrar_factura_programa(jsonb) to authenticated;
grant execute on function public.anular_factura_programa(uuid, text) to authenticated;
grant execute on function public.programa_facturas_lista(uuid) to authenticated;

-- Listo. En la app: Programa del gobierno → "Facturas al gobierno".
