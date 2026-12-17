-- =====================================================================
-- GasBol Control · 12 · PAGO COMBINADO (varias formas de pago a la vez)
-- Pegar una sola vez en Supabase → SQL Editor (después del 11).
-- Se puede volver a ejecutar sin problema.
--
--   Un cliente puede pagar una parte en efectivo, otra por QR y otra por
--   depósito. Se guarda todo junto o nada (si algo falla, no queda nada a
--   medias). Cada parte queda como un cobro con su forma de pago, así la
--   caja del día y las cuentas cuadran igual que siempre.
--   Se ejecuta con los permisos del usuario (mismas reglas que un cobro).
-- =====================================================================

-- p_items = [{forma:'efectivo'|'qr'|'deposito', monto, cuenta_id?}]
-- Devuelve la fecha y hora del cobro (todas las partes llevan la misma).
create or replace function public.registrar_pago_combinado(p_orden uuid, p_items jsonb) returns timestamptz
language plpgsql security invoker set search_path = public as $$
declare it jsonb; o public.ordenes; tot numeric := 0; sal numeric;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null then raise exception 'Orden no encontrada'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Agrega al menos una forma de pago'; end if;
  if jsonb_array_length(p_items) > 3 then raise exception 'Como máximo tres formas de pago en un mismo cobro'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if coalesce(it->>'forma','') not in ('efectivo','qr','deposito') then raise exception 'Forma de pago no válida'; end if;
    if coalesce(nullif(it->>'monto','')::numeric, 0) <= 0 then raise exception 'Cada forma de pago debe tener un monto mayor a 0'; end if;
    tot := tot + (it->>'monto')::numeric;
  end loop;
  sal := public.saldo_cliente(o);
  if tot > sal then raise exception 'El total del cobro (Bs %) es mayor al saldo de la orden (Bs %)', tot, sal; end if;
  -- una inserción por parte: cada una se valida con el saldo ya actualizado
  for it in select * from jsonb_array_elements(p_items) loop
    insert into public.pagos (orden_id, monto, forma, cuenta_id)
    values (p_orden, (it->>'monto')::numeric, it->>'forma', case when it->>'forma' = 'deposito' then nullif(it->>'cuenta_id','')::uuid end);
  end loop;
  return now();
end $$;
grant execute on function public.registrar_pago_combinado(uuid, jsonb) to authenticated;

-- Listo. En la app: orden → Registrar pago → "+ Agregar otra forma de pago".
