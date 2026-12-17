-- =====================================================================
-- GasBol Control · 13 · FACTURA DE LA ORDEN: MONTO FACTURADO OBLIGATORIO
-- Pegar una sola vez en Supabase → SQL Editor (después del 12).
-- Se puede volver a ejecutar sin problema.
--
--   · En cada orden se registra si lleva factura: N° y MONTO FACTURADO
--     (se escribe a mano: no siempre es el total que pagó el cliente),
--     o "Sin factura" (monto facturado = 0).
--   · Una orden de taller no pasa a "Terminado" si no se registró este paso.
--     Una venta de mostrador no se entrega sin este paso.
--   · Los impuestos (IVA + IT) se calculan sobre el monto facturado.
--   · Nada se borra: los cambios quedan en la auditoría.
-- =====================================================================

alter table public.ordenes add column if not exists monto_facturado numeric(12,2);
alter table public.ordenes add column if not exists factura_registrada boolean not null default false;

-- Órdenes que ya pasaron de "en trabajo" (o ya tenían factura): quedan registradas como estaban
do $$
begin
  if exists (select 1 from public.ordenes where not factura_registrada
               and (estado not in ('recibido','en_trabajo') or con_factura or anulado)) then
    alter table public.ordenes disable trigger user;
    update public.ordenes
       set factura_registrada = true,
           monto_facturado = case when con_factura then greatest(precio - public.dev_importe(id), 0) else 0 end
     where not factura_registrada and (estado not in ('recibido','en_trabajo') or con_factura or anulado);
    alter table public.ordenes enable trigger user;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Reglas: el monto facturado solo se cambia con su botón, y sin este paso
-- no se termina el trabajo
-- ---------------------------------------------------------------------
create or replace function public.trg_ordenes_factura() returns trigger
language plpgsql as $$
begin
  if (new.monto_facturado is distinct from old.monto_facturado or new.factura_registrada is distinct from old.factura_registrada)
     and coalesce(current_setting('gasbol.fin_interno', true),'0') <> '1' then
    raise exception 'La factura de la orden se registra con su botón (Factura, crédito y devoluciones)';
  end if;
  if new.estado is distinct from old.estado and not new.factura_registrada and not new.anulado
     and coalesce(current_setting('gasbol.migracion', true),'0') <> '1'
     and ((new.tipo = 'taller' and new.estado = 'terminado' and old.estado in ('recibido','en_trabajo'))
          or (new.tipo = 'venta' and new.estado = 'entregado')) then
    raise exception 'Antes de % falta registrar la factura de la orden N° %: escribe el N° y el monto facturado, o marca "Sin factura" (en la orden, recuadro "Factura, crédito y devoluciones").',
      case when new.tipo = 'venta' then 'entregar' else 'marcar el trabajo como terminado' end, new.numero;
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_factura on public.ordenes;
create trigger trg_ordenes_factura before update on public.ordenes
  for each row execute function public.trg_ordenes_factura();

-- ---------------------------------------------------------------------
-- Registrar la factura de una orden (o "Sin factura")
-- ---------------------------------------------------------------------
create or replace function public.registrar_factura_orden(p_orden uuid, p_con_factura boolean, p_nro text, p_monto numeric) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ordenes;
begin
  if not (public.puede('caja','editar') or public.puede('finanzas','editar') or public.puede('ordenes','editar')) or public.es_taller() then
    raise exception 'No tienes permiso para registrar la factura';
  end if;
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or o.anulado then raise exception 'Orden no encontrada o anulada'; end if;
  if not public.puede_sucursal(o.sucursal_id) then raise exception 'La orden es de otra sucursal'; end if;
  if p_con_factura then
    if coalesce(btrim(p_nro),'') = '' then raise exception 'Escribe el número de factura'; end if;
    if p_monto is null or p_monto <= 0 then raise exception 'Escribe el monto facturado (mayor a 0)'; end if;
  end if;
  perform set_config('gasbol.fin_interno', '1', true);
  update public.ordenes
     set con_factura = p_con_factura,
         nro_factura = case when p_con_factura then btrim(p_nro) end,
         monto_facturado = case when p_con_factura then round(p_monto, 2) else 0 end,
         factura_registrada = true
   where id = o.id;
  perform set_config('gasbol.fin_interno', '0', true);
end $$;
grant execute on function public.registrar_factura_orden(uuid, boolean, text, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Impuestos de una orden facturada: monto facturado × (IVA + IT)
-- (si una orden antigua no tiene monto, se usa precio − devoluciones)
-- ---------------------------------------------------------------------
create or replace function public.impuesto_orden(p_orden uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare o public.ordenes; c public.configuracion; base numeric;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or not o.con_factura then return 0; end if;
  select * into c from public.configuracion where id = 1;
  base := coalesce((to_jsonb(o)->>'monto_facturado')::numeric, o.precio - public.dev_importe(o.id));
  return round(base * (coalesce(c.iva_pct, 13) + coalesce(c.it_pct, 3)) / 100, 2);
end $$;

-- Listo. En la app: orden → "Factura, crédito y devoluciones" → Con factura / Sin factura.
