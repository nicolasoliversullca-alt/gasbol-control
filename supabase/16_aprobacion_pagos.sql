-- =====================================================================
-- GasBol · Archivo 16: la secretaria registra compras y pide los pagos;
-- un socio aprueba la compra y aprueba el pago.
-- Pegar en Supabase → SQL Editor → Run, DESPUÉS del 15. Se puede volver
-- a ejecutar sin problema.
--
--  1. La secretaria tiene el permiso "Compras: editar" (registrar).
--  2. La compra que registra la secretaria queda "Por aprobar" hasta que
--     un socio la apruebe (esto ya existía; se mantiene la regla de dos
--     socios para compras grandes, según Configuración).
--  3. NUEVO: la secretaria no paga directamente. Registra una "solicitud
--     de pago" (monto, de dónde sale, comprobante). El dinero no se
--     mueve hasta que un socio la aprueba; al aprobar se crea el pago real.
--     El socio también puede rechazarla con motivo. Nada se borra.
-- =====================================================================

-- ---------- 1. Permiso de compras para la secretaria ----------
create or replace function public.permisos_por_rol(r text) returns jsonb
language sql immutable as $$
  select case r
    when 'secretaria' then '{"vehiculos":"editar","ordenes":"editar","caja":"editar","seguimiento":"editar","alertas":"ver","programa":"editar","inventario":"ver","compras":"editar"}'::jsonb
    when 'tecnico'    then '{"ordenes":"editar"}'::jsonb
    when 'ayudante'   then '{"ordenes":"editar"}'::jsonb
    else '{}'::jsonb
  end
$$;

do $$
begin
  -- solo a las secretarias que todavía no tenían ningún permiso de compras
  perform set_config('gasbol.fin_interno', 'on', true);
  alter table public.profiles disable trigger trg_proteger_perfil;
  update public.profiles set permisos = coalesce(permisos, '{}'::jsonb) || '{"compras":"editar"}'::jsonb
   where rol = 'secretaria' and not (coalesce(permisos, '{}'::jsonb) ? 'compras');
  alter table public.profiles enable trigger trg_proteger_perfil;
end $$;

-- ---------- 2. Solicitudes de pago ----------
create table if not exists public.pagos_solicitudes (
  id             uuid primary key default gen_random_uuid(),
  compra_id      uuid not null references public.compras(id),
  monto          numeric(12,2) not null check (monto > 0),
  origen         text not null default 'cuenta' check (origen in ('cuenta','caja')),
  cuenta_id      uuid references public.cuentas(id),
  referencia     text check (referencia is null or char_length(referencia) <= 100),
  comprobante    text,
  nota           text check (nota is null or char_length(nota) <= 500),
  estado         text not null default 'por_aprobar' check (estado in ('por_aprobar','aprobado','rechazado','retirado')),
  solicitado_por uuid default auth.uid() references auth.users(id),
  creado         timestamptz not null default now(),
  revisado_por   uuid references auth.users(id),
  revisado_en    timestamptz,
  motivo         text,
  pago_id        uuid references public.pagos_egresos(id)
);
create index if not exists pagos_solicitudes_compra_idx on public.pagos_solicitudes (compra_id);
create index if not exists pagos_solicitudes_estado_idx on public.pagos_solicitudes (estado) where estado = 'por_aprobar';

alter table public.pagos_solicitudes enable row level security;
drop policy if exists ps_leer on public.pagos_solicitudes;
create policy ps_leer on public.pagos_solicitudes for select to authenticated using (
  public.puede('compras') and (public.es_socio() or exists (
    select 1 from public.compras c where c.id = compra_id and c.sucursal_id = public.mi_sucursal())));
-- sin políticas de alta o cambio: solo se escribe con las funciones de abajo

drop trigger if exists trg_auditoria on public.pagos_solicitudes;
create trigger trg_auditoria after insert or update or delete on public.pagos_solicitudes
  for each row execute function public.registrar_auditoria();

-- Lo que falta pagar de una compra, descontando lo ya pedido y aún no aprobado
create or replace function public.saldo_libre_compra(p_compra uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id)
         - coalesce((select sum(s.monto) from public.pagos_solicitudes s where s.compra_id = c.id and s.estado = 'por_aprobar'), 0)
  from public.compras c where c.id = p_compra
$$;

-- La secretaria (o quien tenga Compras: editar) pide el pago
create or replace function public.solicitar_pago_compra(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.compras; sid uuid; m numeric := round(coalesce(nullif(p->>'monto','')::numeric, 0), 2);
  org text := coalesce(nullif(p->>'origen',''), 'cuenta'); cta uuid := nullif(p->>'cuenta_id','')::uuid; libre numeric;
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  perform public.exigir('compras','editar');
  select * into c from public.compras where id = nullif(p->>'compra_id','')::uuid for update;
  if c.id is null then raise exception 'Compra no encontrada'; end if;
  if not public.es_socio() and c.sucursal_id is distinct from public.mi_sucursal() then raise exception 'Esa compra es de otra sucursal'; end if;
  if c.estado <> 'aprobada' then raise exception 'Primero un socio tiene que aprobar la compra'; end if;
  if m <= 0 then raise exception 'El monto debe ser mayor a 0'; end if;
  if org not in ('cuenta','caja') then raise exception 'Elige de dónde sale el dinero'; end if;
  if cta is not null and not exists (select 1 from public.cuentas where id = cta and activa) then raise exception 'Esa cuenta no está activa'; end if;
  libre := public.saldo_libre_compra(c.id);
  if m > libre then raise exception 'El pago (Bs %) es mayor a lo que falta pagar o pedir (Bs %)', m, libre; end if;
  insert into public.pagos_solicitudes (compra_id, monto, origen, cuenta_id, referencia, comprobante, nota)
  values (c.id, m, org, case when org = 'cuenta' then cta end, nullif(btrim(p->>'referencia'),''), nullif(p->>'comprobante',''), nullif(btrim(p->>'nota'),''))
  returning id into sid;
  return sid;
end $$;

-- Un socio aprueba: recién ahí se registra el pago real (sale el dinero)
create or replace function public.aprobar_pago_compra(p_solicitud uuid, p jsonb default '{}'::jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare s public.pagos_solicitudes; pid uuid; org text; cta uuid; c public.compras;
begin
  if auth.uid() is null or not public.es_socio() then raise exception 'Solo un socio aprueba pagos'; end if;
  select * into s from public.pagos_solicitudes where id = p_solicitud for update;
  if s.id is null then raise exception 'Solicitud no encontrada'; end if;
  if s.estado <> 'por_aprobar' then raise exception 'Esta solicitud ya está %', s.estado; end if;
  select * into c from public.compras where id = s.compra_id;
  if c.estado <> 'aprobada' then raise exception 'La compra ya no está aprobada (está %): rechaza esta solicitud', c.estado; end if;
  org := coalesce(nullif(p->>'origen',''), s.origen);
  cta := case when org = 'cuenta' then coalesce(nullif(p->>'cuenta_id','')::uuid, s.cuenta_id) end;
  -- el pago real: lo valida el control de siempre (saldo de la compra, cuenta activa, fecha)
  insert into public.pagos_egresos (tipo, compra_id, fecha, monto, origen, cuenta_id, referencia, comprobante)
  values ('compra', s.compra_id, coalesce(nullif(p->>'fecha','')::date, public.hoy_bo()), s.monto, org, cta,
          coalesce(nullif(btrim(p->>'referencia'),''), s.referencia), s.comprobante)
  returning id into pid;
  update public.pagos_solicitudes set estado = 'aprobado', revisado_por = auth.uid(), revisado_en = now(), pago_id = pid,
    origen = org, cuenta_id = cta where id = s.id;
  return pid;
end $$;

-- Un socio la rechaza, o quien la pidió la retira (siempre con motivo)
create or replace function public.rechazar_pago_compra(p_solicitud uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.pagos_solicitudes;
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  select * into s from public.pagos_solicitudes where id = p_solicitud for update;
  if s.id is null then raise exception 'Solicitud no encontrada'; end if;
  if s.estado <> 'por_aprobar' then raise exception 'Esta solicitud ya está %', s.estado; end if;
  if public.es_socio() then
    update public.pagos_solicitudes set estado = 'rechazado', revisado_por = auth.uid(), revisado_en = now(), motivo = btrim(p_motivo) where id = s.id;
  elsif s.solicitado_por = auth.uid() then
    update public.pagos_solicitudes set estado = 'retirado', revisado_por = auth.uid(), revisado_en = now(), motivo = btrim(p_motivo) where id = s.id;
  else
    raise exception 'Solo un socio o quien la pidió puede hacer esto';
  end if;
end $$;

-- Lista para la pantalla de compras
drop function if exists public.pagos_solicitudes_lista(uuid);
create or replace function public.pagos_solicitudes_lista(p_sucursal uuid default null)
returns table (id uuid, compra_id uuid, compra_numero bigint, proveedor text, sucursal text, monto numeric, origen text,
               cuenta_id uuid, cuenta text, referencia text, comprobante text, nota text, estado text,
               solicitado_por text, solicitado_id uuid, creado timestamptz, revisado_por text, revisado_en timestamptz, motivo text, saldo_compra numeric)
language sql stable security definer set search_path = public as $$
  select s.id, s.compra_id, c.numero, pr.nombre, su.nombre, s.monto, s.origen, s.cuenta_id, cu.nombre, s.referencia, s.comprobante, s.nota, s.estado,
         ps.nombre, s.solicitado_por, s.creado, pv.nombre, s.revisado_en, s.motivo,
         c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id)
  from public.pagos_solicitudes s
  join public.compras c on c.id = s.compra_id
  join public.proveedores pr on pr.id = c.proveedor_id
  join public.sucursales su on su.id = c.sucursal_id
  left join public.cuentas cu on cu.id = s.cuenta_id
  left join public.profiles ps on ps.id = s.solicitado_por
  left join public.profiles pv on pv.id = s.revisado_por
  where auth.uid() is not null and public.puede('compras')
    and (public.es_socio() or c.sucursal_id = public.mi_sucursal())
    and (p_sucursal is null or c.sucursal_id = p_sucursal)
    and (s.estado = 'por_aprobar' or s.creado > now() - interval '60 days')
  order by (s.estado = 'por_aprobar') desc, s.creado desc
$$;

-- Si la compra se rechaza o se anula, sus pagos pedidos se cierran solos (con motivo)
create or replace function public.trg_compra_cierra_pedidos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado in ('rechazada','anulada') and old.estado is distinct from new.estado then
    update public.pagos_solicitudes
       set estado = 'rechazado', revisado_por = auth.uid(), revisado_en = now(),
           motivo = 'La compra fue ' || case new.estado when 'anulada' then 'anulada' else 'rechazada' end
     where compra_id = new.id and estado = 'por_aprobar';
  end if;
  return new;
end $$;
drop trigger if exists trg_compra_cierra_pedidos on public.compras;
create trigger trg_compra_cierra_pedidos after update of estado on public.compras
  for each row execute function public.trg_compra_cierra_pedidos();
revoke execute on function public.trg_compra_cierra_pedidos() from public, anon, authenticated;

-- ---------- Permisos de ejecución (como en el archivo 15) ----------
revoke execute on function public.saldo_libre_compra(uuid) from public, anon, authenticated;
revoke execute on function public.solicitar_pago_compra(jsonb), public.aprobar_pago_compra(uuid, jsonb),
  public.rechazar_pago_compra(uuid, text), public.pagos_solicitudes_lista(uuid), public.permisos_por_rol(text) from public, anon;
grant execute on function public.solicitar_pago_compra(jsonb), public.aprobar_pago_compra(uuid, jsonb),
  public.rechazar_pago_compra(uuid, text), public.pagos_solicitudes_lista(uuid), public.permisos_por_rol(text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.saldo_libre_compra(uuid), public.solicitar_pago_compra(jsonb), public.aprobar_pago_compra(uuid, jsonb),
      public.rechazar_pago_compra(uuid, text), public.pagos_solicitudes_lista(uuid) to service_role;
  end if;
end $$;
