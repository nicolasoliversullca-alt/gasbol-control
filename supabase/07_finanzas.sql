-- =====================================================================
-- APP DE CONTROL GASBOL · MEJORAS FINANCIERAS (archivo 07)
-- Compras por factura con costo promedio, cuentas por pagar y por cobrar,
-- devoluciones, presupuesto vs real, reparto de gastos compartidos,
-- impuestos (IVA 13 % e IT 3 % incluidos en el precio), rentabilidad,
-- estado de resultados, flujo real y puestos (Gerencia, Contabilidad…).
--
-- Se pega en Supabase → SQL Editor DESPUÉS de los archivos 01 al 06.
-- Se puede volver a ejecutar sin perder datos. Nada se borra: todo se anula
-- con motivo y queda en la auditoría.
-- IMPORTANTE: los cálculos de impuestos son una guía de gestión; las tasas
-- se cambian en Configuración y el contador debe validarlas.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. PARÁMETROS
-- ---------------------------------------------------------------------
alter table public.configuracion add column if not exists iva_pct numeric(5,2) not null default 13;
alter table public.configuracion add column if not exists it_pct numeric(5,2) not null default 3;
-- true: el costo de lo comprado con factura se guarda sin el 13 % (crédito fiscal que se recupera)
alter table public.configuracion add column if not exists costo_sin_credito_fiscal boolean not null default true;
-- con qué dato real se reparten los gastos generales entre sucursales
alter table public.configuracion add column if not exists base_reparto text not null default 'ventas';
alter table public.configuracion drop constraint if exists configuracion_base_reparto_check;
alter table public.configuracion add constraint configuracion_base_reparto_check
  check (base_reparto in ('ventas','unidades','gastos_propios'));
alter table public.configuracion add column if not exists dias_credito_cliente int not null default 30;

-- ---------------------------------------------------------------------
-- 2. PUESTOS (Gerencia, Contabilidad, Compras, Ventas, Encargado de sucursal)
--    El puesto carga permisos sugeridos; el socio los puede ajustar uno por uno.
--    Gerencia y Contabilidad ven los reportes financieros de todas las sucursales.
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists puesto text;
alter table public.profiles drop constraint if exists profiles_puesto_check;
alter table public.profiles add constraint profiles_puesto_check
  check (puesto is null or puesto in ('gerencia','contabilidad','compras','ventas','encargado'));

create or replace function public.permisos_por_puesto(p text) returns jsonb
language sql immutable as $$
  select case p
    when 'gerencia'     then '{"vehiculos":"ver","ordenes":"ver","caja":"ver","seguimiento":"ver","alertas":"ver","programa":"ver","inventario":"ver","compras":"ver","personal":"ver","metas":"ver","reportes":"editar","finanzas":"ver","rentabilidad":"ver"}'::jsonb
    when 'contabilidad' then '{"caja":"ver","programa":"ver","inventario":"ver","compras":"ver","reportes":"editar","finanzas":"editar","rentabilidad":"ver"}'::jsonb
    when 'compras'      then '{"inventario":"editar","compras":"editar","finanzas":"ver"}'::jsonb
    when 'ventas'       then '{"vehiculos":"editar","ordenes":"editar","caja":"editar","seguimiento":"editar","alertas":"ver","programa":"editar","inventario":"ver"}'::jsonb
    when 'encargado'    then '{"vehiculos":"editar","ordenes":"editar","caja":"editar","seguimiento":"editar","alertas":"editar","programa":"editar","inventario":"editar","compras":"editar","personal":"ver","metas":"ver","reportes":"ver","finanzas":"ver","rentabilidad":"ver"}'::jsonb
    else '{}'::jsonb end
$$;

create or replace function public.trg_profiles_puesto() returns trigger
language plpgsql as $$
begin
  if new.puesto is distinct from old.puesto and new.permisos = old.permisos and new.puesto is not null then
    new.permisos := public.permisos_por_puesto(new.puesto);
  end if;
  return new;
end $$;
drop trigger if exists trg_profiles_puesto on public.profiles;
create trigger trg_profiles_puesto before update on public.profiles
  for each row execute function public.trg_profiles_puesto();

create or replace function public.ve_todas() returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_socio() or exists (select 1 from public.profiles where id = auth.uid() and activo and puesto in ('gerencia','contabilidad'))
$$;

-- Sucursal que puede consultar el usuario en los reportes financieros (null = todas)
create or replace function public.fin_suc(p_sucursal uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select case when public.ve_todas() then p_sucursal else public.mi_sucursal() end
$$;

create or replace function public.exigir(p_modulo text, p_nivel text default 'ver') returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.puede(p_modulo, p_nivel) then
    raise exception 'No tienes permiso para esta parte (%: %)', p_modulo, case p_nivel when 'editar' then 'modificar' else 'ver' end;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. GRUPO DE GASTO "Devoluciones" (dinero devuelto a clientes desde la caja)
--    No se cuenta como gasto: se resta de las ventas.
-- ---------------------------------------------------------------------
insert into public.gasto_grupos (nombre, descripcion, orden)
values ('Devoluciones', 'Dinero devuelto a clientes (se resta de las ventas, no es gasto)', 12)
on conflict (nombre) do nothing;
insert into public.gasto_conceptos (grupo_id, nombre, tipo)
select id, 'Devolución a cliente', 'servicio' from public.gasto_grupos where nombre = 'Devoluciones'
on conflict (grupo_id, nombre) do nothing;

-- ---------------------------------------------------------------------
-- 4. PROVEEDORES: ficha completa
-- ---------------------------------------------------------------------
alter table public.proveedores add column if not exists razon_social text;
alter table public.proveedores add column if not exists direccion text;
alter table public.proveedores add column if not exists correo text;
alter table public.proveedores add column if not exists condicion_pago text not null default 'contado';
alter table public.proveedores drop constraint if exists proveedores_condicion_pago_check;
alter table public.proveedores add constraint proveedores_condicion_pago_check check (condicion_pago in ('contado','credito'));
alter table public.proveedores add column if not exists dias_credito int not null default 0;
alter table public.proveedores add column if not exists notas text;

-- ---------------------------------------------------------------------
-- 5. COMPRAS POR FACTURA (se amplía la tabla de compras existente)
-- ---------------------------------------------------------------------
alter table public.compras add column if not exists con_factura boolean not null default false;
alter table public.compras add column if not exists nro_factura text;
alter table public.compras add column if not exists fecha_factura date;
alter table public.compras add column if not exists fecha_vencimiento date;
alter table public.compras add column if not exists forma_pago text not null default 'contado';
alter table public.compras drop constraint if exists compras_forma_pago_check;
alter table public.compras add constraint compras_forma_pago_check check (forma_pago in ('contado','credito'));
alter table public.compras add column if not exists descuento numeric(12,2) not null default 0;
alter table public.compras add column if not exists subtotal numeric(12,2);
alter table public.compras add column if not exists credito_fiscal numeric(12,2) not null default 0;
alter table public.compras add column if not exists base_imponible numeric(12,2);

alter table public.compra_items add column if not exists descuento numeric(12,2) not null default 0;
alter table public.compra_items add column if not exists costo_final numeric(14,4);   -- costo real por unidad (con descuentos, sin crédito fiscal)

-- Historial de costos de cada producto (para ver cómo se movió el costo promedio)
create table if not exists public.costos_historial (
  id             bigserial primary key,
  producto_id    uuid not null references public.productos(id),
  fecha          timestamptz not null default now(),
  compra_id      uuid references public.compras(id),
  cantidad       numeric(12,2),
  costo_compra   numeric(14,4),
  stock_antes    numeric(12,2),
  costo_anterior numeric(12,2),
  costo_nuevo    numeric(12,2),
  usuario        uuid default auth.uid()
);

-- Costo promedio ponderado: (stock anterior × costo anterior + cantidad comprada × costo de compra) ÷ stock nuevo
create or replace function public.aplicar_costo_compra(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare it public.compra_items; pr public.productos; total numeric; antes numeric; cc numeric; nuevo numeric;
begin
  select * into it from public.compra_items where id = p_item;
  select * into pr from public.productos where id = it.producto_id for update;
  cc := coalesce(it.costo_final, it.costo_unitario);
  select coalesce(sum(cantidad), 0) into total from public.stock where producto_id = it.producto_id;   -- ya incluye lo recibido
  antes := greatest(total - it.cantidad, 0);
  nuevo := round(case when antes + it.cantidad > 0 then (antes * pr.costo + it.cantidad * cc) / (antes + it.cantidad) else cc end, 2);
  update public.productos set costo = nuevo where id = pr.id;
  insert into public.costos_historial (producto_id, compra_id, cantidad, costo_compra, stock_antes, costo_anterior, costo_nuevo)
  values (pr.id, it.compra_id, it.cantidad, cc, antes, pr.costo, nuevo);
end $$;
revoke execute on function public.aplicar_costo_compra(uuid) from public, anon, authenticated;

-- Registrar una compra con factura (o sin factura), al contado o a crédito.
-- p: {sucursal_id, proveedor_id, tipo:'inventario'|'gasto', concepto_id, detalle, comprobante,
--     con_factura, nro_factura, fecha_factura, forma_pago:'contado'|'credito', fecha_vencimiento,
--     descuento, monto_total (solo gasto), items:[{producto_id, cantidad, costo_unitario, descuento}]}
create or replace function public.crear_compra_factura(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  cid uuid; it jsonb; suc uuid; lim numeric; tipo text := p->>'tipo'; yo_socio boolean := public.es_socio();
  cfg public.configuracion; prov public.proveedores;
  bruto numeric := 0; desc_items numeric := 0; sub numeric; descu numeric := coalesce(nullif(p->>'descuento','')::numeric, 0);
  total numeric; cf numeric := 0; fac boolean := coalesce((p->>'con_factura')::boolean, false);
  forma text := coalesce(nullif(p->>'forma_pago',''), 'contado'); vence date; ffac date; linea numeric; costo_f numeric;
begin
  perform public.exigir('compras','editar');
  select * into cfg from public.configuracion where id = 1;
  suc := case when yo_socio then coalesce(nullif(p->>'sucursal_id','')::uuid, public.mi_sucursal()) else public.mi_sucursal() end;
  if suc is null then raise exception 'Elige la sucursal'; end if;
  select * into prov from public.proveedores where id = nullif(p->>'proveedor_id','')::uuid;
  if prov.id is null then raise exception 'Elige el proveedor'; end if;
  if not prov.activo then raise exception 'El proveedor está inactivo'; end if;
  if descu < 0 then raise exception 'El descuento no puede ser negativo'; end if;
  if forma not in ('contado','credito') then raise exception 'Forma de pago no válida'; end if;

  ffac := coalesce(nullif(p->>'fecha_factura','')::date, public.hoy_bo());
  if fac then
    if coalesce(btrim(p->>'nro_factura'),'') = '' then raise exception 'Escribe el número de la factura'; end if;
    if ffac > public.hoy_bo() then raise exception 'La fecha de la factura no puede ser futura'; end if;
    if exists (select 1 from public.compras where proveedor_id = prov.id and con_factura and nro_factura = btrim(p->>'nro_factura') and estado <> 'anulada') then
      raise exception 'Esa factura de % ya está registrada', prov.nombre;
    end if;
  end if;
  if forma = 'credito' then
    vence := coalesce(nullif(p->>'fecha_vencimiento','')::date, ffac + greatest(prov.dias_credito, 1));
    if vence < ffac then raise exception 'El vencimiento no puede ser antes de la fecha de la factura'; end if;
  else
    vence := ffac;
  end if;

  if tipo = 'inventario' then
    if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Agrega los productos de la compra'; end if;
    for it in select * from jsonb_array_elements(p->'items') loop
      if coalesce((it->>'cantidad')::numeric, 0) <= 0 then raise exception 'Las cantidades deben ser mayores a 0'; end if;
      if coalesce((it->>'costo_unitario')::numeric, -1) < 0 then raise exception 'El costo no puede ser negativo'; end if;
      if coalesce(nullif(it->>'descuento','')::numeric, 0) < 0 then raise exception 'El descuento no puede ser negativo'; end if;
      if coalesce(nullif(it->>'descuento','')::numeric, 0) > (it->>'cantidad')::numeric * (it->>'costo_unitario')::numeric then
        raise exception 'El descuento de un producto no puede ser mayor a su importe';
      end if;
      bruto := bruto + (it->>'cantidad')::numeric * (it->>'costo_unitario')::numeric;
      desc_items := desc_items + coalesce(nullif(it->>'descuento','')::numeric, 0);
    end loop;
    sub := round(bruto - desc_items, 2);
  elsif tipo = 'gasto' then
    if (p->>'concepto_id') is null then raise exception 'Elige el grupo y el concepto del gasto'; end if;
    sub := round(coalesce(nullif(p->>'monto_total','')::numeric, 0), 2);
  else raise exception 'Tipo de compra no válido';
  end if;
  if descu > sub then raise exception 'El descuento general no puede ser mayor al subtotal'; end if;
  total := round(sub - descu, 2);
  if total <= 0 then raise exception 'El total de la compra debe ser mayor a 0'; end if;
  if fac then cf := round(total * cfg.iva_pct / 100, 2); end if;
  select limite_compra_doble into lim from public.configuracion where id = 1;

  insert into public.compras (sucursal_id, proveedor_id, tipo, concepto_id, detalle, monto_total, fecha_pago_prevista, comprobante,
                              necesita_dos, aprobado1, aprobado1_en, estado,
                              con_factura, nro_factura, fecha_factura, fecha_vencimiento, forma_pago, descuento, subtotal, credito_fiscal, base_imponible)
  values (suc, prov.id, tipo, case when tipo = 'gasto' then (p->>'concepto_id')::uuid end,
          nullif(btrim(p->>'detalle'),''), total, vence, nullif(p->>'comprobante',''),
          total >= lim, case when yo_socio then auth.uid() end, case when yo_socio then now() end,
          case when yo_socio and total < lim then 'aprobada' else 'por_aprobar' end,
          fac, case when fac then btrim(p->>'nro_factura') end, ffac, case when forma = 'credito' then vence end, forma,
          descu, sub, cf, total - cf)
  returning id into cid;

  if tipo = 'inventario' then
    for it in select * from jsonb_array_elements(p->'items') loop
      linea := (it->>'cantidad')::numeric * (it->>'costo_unitario')::numeric - coalesce(nullif(it->>'descuento','')::numeric, 0);
      linea := linea - case when sub > 0 then descu * linea / sub else 0 end;            -- parte del descuento general
      if fac and cfg.costo_sin_credito_fiscal then linea := linea * (1 - cfg.iva_pct / 100); end if;
      costo_f := round(linea / (it->>'cantidad')::numeric, 4);
      insert into public.compra_items (compra_id, producto_id, cantidad, costo_unitario, descuento, costo_final)
      values (cid, (it->>'producto_id')::uuid, (it->>'cantidad')::numeric, (it->>'costo_unitario')::numeric,
              coalesce(nullif(it->>'descuento','')::numeric, 0), costo_f);
    end loop;
  end if;
  return cid;
end $$;

-- ---------------------------------------------------------------------
-- 6. DEVOLUCIONES (de clientes y a proveedores)
-- ---------------------------------------------------------------------
create sequence if not exists public.devoluciones_numero_seq;
create table if not exists public.devoluciones (
  id               uuid primary key default gen_random_uuid(),
  numero           bigint not null default nextval('public.devoluciones_numero_seq') unique,
  fecha            date not null default public.hoy_bo(),
  tipo             text not null check (tipo in ('cliente','proveedor')),
  sucursal_id      uuid not null references public.sucursales(id),
  orden_id         uuid references public.ordenes(id),
  compra_id        uuid references public.compras(id),
  motivo           text not null,
  -- cliente: saldo (se rebaja de lo que debe) | efectivo | qr | cuenta | ninguna (solo mercadería)
  -- proveedor: nota_credito (rebaja lo que se le debe) | cuenta (devuelve el dinero al banco) | ninguna
  forma            text not null check (forma in ('saldo','efectivo','qr','cuenta','nota_credito','ninguna')),
  monto            numeric(12,2) not null default 0 check (monto >= 0),   -- dinero devuelto o rebajado
  cuenta_id        uuid references public.cuentas(id),
  caja_mov_id      uuid references public.caja_movimientos(id),
  comprobante      text,
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text,
  anulado_por      uuid references auth.users(id)
);
create table if not exists public.devolucion_items (
  id              uuid primary key default gen_random_uuid(),
  devolucion_id   uuid not null references public.devoluciones(id),
  producto_id     uuid references public.productos(id),     -- null = devolución de un servicio (solo dinero)
  compra_item_id  uuid references public.compra_items(id),
  detalle         text,
  cantidad        numeric(12,2) not null default 0 check (cantidad >= 0),
  importe         numeric(12,2) not null check (importe >= 0),  -- valor de venta (cliente) o de compra (proveedor)
  costo_unitario  numeric(14,4) not null default 0,
  reingresa       boolean not null default false,               -- vuelve al inventario
  series          text[] not null default '{}'
);

alter table public.movimientos_inventario drop constraint if exists movimientos_inventario_tipo_check;
alter table public.movimientos_inventario add constraint movimientos_inventario_tipo_check
  check (tipo in ('compra','uso','venta','traspaso_salida','traspaso_entrada','ajuste','anulacion','conteo','stock_inicial',
                  'devolucion_cliente','devolucion_proveedor'));

-- Las devoluciones solo se registran y anulan con sus funciones
create or replace function public.trg_devoluciones_guardia() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('gasbol.dev_interno', true),'0') <> '1' then
    raise exception 'Las devoluciones se registran y anulan desde la app';
  end if;
  return new;
end $$;
drop trigger if exists trg_devoluciones_guardia on public.devoluciones;
create trigger trg_devoluciones_guardia before insert or update or delete on public.devoluciones
  for each row execute function public.trg_devoluciones_guardia();
drop trigger if exists trg_devolucion_items_guardia on public.devolucion_items;
create trigger trg_devolucion_items_guardia before insert or update or delete on public.devolucion_items
  for each row execute function public.trg_devoluciones_guardia();

-- Lo que ya se devolvió de una orden / de una compra
create or replace function public.dev_importe(p_orden uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(i.importe), 0) from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
   where d.orden_id = p_orden and d.tipo = 'cliente' and not d.anulado
$$;
create or replace function public.dev_costo(p_orden uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(round(sum(i.cantidad * i.costo_unitario), 2), 0) from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
   where d.orden_id = p_orden and d.tipo = 'cliente' and not d.anulado and i.reingresa
$$;
create or replace function public.credito_devoluciones(p_orden uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(monto), 0) from public.devoluciones where orden_id = p_orden and tipo = 'cliente' and forma = 'saldo' and not anulado
$$;
create or replace function public.dinero_devuelto(p_orden uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(monto), 0) from public.devoluciones where orden_id = p_orden and tipo = 'cliente' and forma in ('efectivo','qr','cuenta') and not anulado
$$;
create or replace function public.credito_compra(p_compra uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(monto), 0) from public.devoluciones where compra_id = p_compra and tipo = 'proveedor' and forma = 'nota_credito' and not anulado
$$;
create or replace function public.devuelto_compra(p_compra uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(i.importe), 0) from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
   where d.compra_id = p_compra and d.tipo = 'proveedor' and not d.anulado
$$;

-- Devolución de un cliente.
-- p: {orden_id, motivo, forma, cuenta_id, comprobante,
--     items:[{producto_id, cantidad, reingresa, series:[...]} | {detalle, importe}]}  (importe solo para servicios)
create or replace function public.registrar_devolucion_cliente(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  o public.ordenes; it jsonb; did uuid; v_forma text := p->>'forma'; total numeric := 0; imp numeric; cant numeric;
  v_vend numeric; precio_u numeric; costo_u numeric; ya numeric; serv_total numeric; ya_serv numeric := 0;
  s text; mid uuid; cfg_concepto uuid; sers text[];
begin
  if not (public.puede('caja','editar') or public.puede('finanzas','editar')) then
    raise exception 'No tienes permiso para registrar devoluciones';
  end if;
  select * into o from public.ordenes where id = nullif(p->>'orden_id','')::uuid for update;
  if o.id is null then raise exception 'Orden no encontrada'; end if;
  if not public.puede_sucursal(o.sucursal_id) then raise exception 'La orden es de otra sucursal'; end if;
  if o.anulado then raise exception 'La orden está anulada'; end if;
  if o.estado in ('recibido','en_trabajo') then raise exception 'La orden todavía no está terminada: quita el producto o servicio de la orden'; end if;
  if coalesce(btrim(p->>'motivo'),'') = '' then raise exception 'Escribe el motivo de la devolución'; end if;
  if v_forma not in ('saldo','efectivo','qr','cuenta','ninguna') then raise exception 'Elige cómo se devuelve el dinero'; end if;
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Indica qué se devuelve'; end if;

  perform set_config('gasbol.dev_interno', '1', true);
  insert into public.devoluciones (tipo, sucursal_id, orden_id, motivo, forma, comprobante)
  values ('cliente', o.sucursal_id, o.id, btrim(p->>'motivo'), v_forma, nullif(p->>'comprobante',''))
  returning id into did;

  for it in select * from jsonb_array_elements(p->'items') loop
    if nullif(it->>'producto_id','') is not null then
      cant := coalesce((it->>'cantidad')::numeric, 0);
      if cant <= 0 then raise exception 'La cantidad devuelta debe ser mayor a 0'; end if;
      select coalesce(sum(cantidad), 0), case when sum(cantidad) > 0 then sum(cantidad * precio_unitario) / sum(cantidad) end,
             case when sum(cantidad) > 0 then sum(cantidad * costo_unitario) / sum(cantidad) end
        into v_vend, precio_u, costo_u
        from public.orden_repuestos where orden_id = o.id and producto_id = (it->>'producto_id')::uuid and orden_repuestos.vendido and not anulado;
      if v_vend = 0 then raise exception 'Ese producto no se vendió en esta orden'; end if;
      select coalesce(sum(i.cantidad), 0) into ya from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
       where d.orden_id = o.id and not d.anulado and i.producto_id = (it->>'producto_id')::uuid and d.id <> did;
      if cant > v_vend - ya then raise exception 'Se quiere devolver % y solo quedan % sin devolver de ese producto', cant, v_vend - ya; end if;
      imp := round(cant * precio_u, 2);
      sers := array(select jsonb_array_elements_text(coalesce(it->'series','[]')));
      if coalesce((it->>'reingresa')::boolean, false) then
        if exists (select 1 from public.productos where id = (it->>'producto_id')::uuid and lleva_serie) then
          if coalesce(array_length(sers,1),0) <> cant then raise exception 'Indica la serie de cada unidad que vuelve al inventario'; end if;
          foreach s in array sers loop
            update public.inventario_series set estado = 'en_stock', sucursal_id = o.sucursal_id, orden_id = null, fecha_salida = null
             where producto_id = (it->>'producto_id')::uuid and nro_serie = s and estado = 'salio' and orden_id = o.id;
            if not found then raise exception 'La serie % no salió en esta orden', s; end if;
          end loop;
        end if;
        perform public.mover_stock((it->>'producto_id')::uuid, o.sucursal_id, cant, 'devolucion_cliente', o.id, 'Devolución de cliente · orden N° ' || o.numero);
      end if;
      insert into public.devolucion_items (devolucion_id, producto_id, cantidad, importe, costo_unitario, reingresa, series)
      values (did, (it->>'producto_id')::uuid, cant, imp, coalesce(costo_u, 0), coalesce((it->>'reingresa')::boolean, false), sers);
    else
      imp := round(coalesce((it->>'importe')::numeric, 0), 2);
      if imp <= 0 then raise exception 'El monto devuelto del servicio debe ser mayor a 0'; end if;
      select coalesce(sum(precio), 0) into serv_total from public.orden_servicios where orden_id = o.id and not anulado;
      select coalesce(sum(i.importe), 0) into ya_serv from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
       where d.orden_id = o.id and not d.anulado and i.producto_id is null and d.id <> did;
      if imp > serv_total - ya_serv then raise exception 'Lo devuelto por servicios (Bs %) pasa el precio de los servicios sin devolver (Bs %)', imp, serv_total - ya_serv; end if;
      ya_serv := ya_serv + imp;
      insert into public.devolucion_items (devolucion_id, detalle, importe)
      values (did, coalesce(nullif(btrim(it->>'detalle'),''), 'Servicio'), imp);
    end if;
    total := total + imp;
  end loop;

  -- Dinero: no puede pasar lo devuelto
  if v_forma = 'saldo' then
    if total > public.saldo_cliente(o) then
      raise exception 'El cliente debe Bs %: no se puede rebajar Bs % de su saldo. Elige devolver el dinero', public.saldo_cliente(o), total;
    end if;
  elsif v_forma in ('efectivo','qr','cuenta') then
    if total > o.pagado - public.dinero_devuelto(o.id) then
      raise exception 'Se quiere devolver Bs % y el cliente solo pagó Bs %', total, o.pagado - public.dinero_devuelto(o.id);
    end if;
    if v_forma in ('efectivo','qr') then
      if coalesce(p->>'comprobante','') = '' then raise exception 'Sube la foto del recibo firmado por el cliente'; end if;
      select c.id into cfg_concepto from public.gasto_conceptos c join public.gasto_grupos g on g.id = c.grupo_id
       where g.nombre = 'Devoluciones' and c.nombre = 'Devolución a cliente';
      insert into public.caja_movimientos (sucursal_id, tipo, monto, concepto, concepto_id, comprobante)
      values (o.sucursal_id, case v_forma when 'efectivo' then 'pago_efectivo' else 'pago_qr' end, total,
              'Devolución · orden N° ' || o.numero, cfg_concepto, p->>'comprobante')
      returning id into mid;
    else
      if not public.es_socio() then raise exception 'Solo un socio devuelve dinero desde una cuenta del banco'; end if;
      if not exists (select 1 from public.cuentas where id = nullif(p->>'cuenta_id','')::uuid and activa) then raise exception 'Elige la cuenta del banco'; end if;
      if public.saldo_cuenta((p->>'cuenta_id')::uuid, public.hoy_bo()) < total then raise exception 'La cuenta no tiene saldo suficiente'; end if;
    end if;
  end if;
  if total > o.precio - (public.dev_importe(o.id) - total) then raise exception 'Lo devuelto pasa el precio de la orden'; end if;

  update public.devoluciones set monto = case when v_forma = 'ninguna' then 0 else total end, caja_mov_id = mid,
         cuenta_id = case when v_forma = 'cuenta' then (p->>'cuenta_id')::uuid end
   where id = did;
  perform set_config('gasbol.dev_interno', '0', true);

  -- Si con la rebaja la orden queda sin saldo, pasa a cobrada
  select * into o from public.ordenes where id = o.id;
  if o.estado = 'terminado' and not o.es_programa and public.saldo_cliente(o) = 0 then
    update public.ordenes set estado = 'cobrado' where id = o.id;
  end if;
  return did;
end $$;

-- Devolución a un proveedor.
-- p: {compra_id, motivo, forma:'nota_credito'|'cuenta'|'ninguna', cuenta_id, comprobante, items:[{compra_item_id, cantidad, series:[...]}]}
create or replace function public.registrar_devolucion_proveedor(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c public.compras; ci public.compra_items; it jsonb; did uuid; v_forma text := p->>'forma'; total numeric := 0; imp numeric;
  cant numeric; ya numeric; unit numeric; s text; sers text[]; saldo numeric;
begin
  perform public.exigir('compras','editar');
  select * into c from public.compras where id = nullif(p->>'compra_id','')::uuid for update;
  if c.id is null then raise exception 'Compra no encontrada'; end if;
  if not public.puede_sucursal(c.sucursal_id) then raise exception 'La compra es de otra sucursal'; end if;
  if c.tipo <> 'inventario' or c.estado <> 'aprobada' or not c.recibida then raise exception 'Solo se devuelve mercadería de compras aprobadas y recibidas'; end if;
  if coalesce(btrim(p->>'motivo'),'') = '' then raise exception 'Escribe el motivo de la devolución'; end if;
  if v_forma not in ('nota_credito','cuenta','ninguna') then raise exception 'Elige cómo responde el proveedor'; end if;
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Indica qué se devuelve'; end if;

  perform set_config('gasbol.dev_interno', '1', true);
  insert into public.devoluciones (tipo, sucursal_id, compra_id, motivo, forma, comprobante)
  values ('proveedor', c.sucursal_id, c.id, btrim(p->>'motivo'), v_forma, nullif(p->>'comprobante',''))
  returning id into did;

  for it in select * from jsonb_array_elements(p->'items') loop
    select * into ci from public.compra_items where id = nullif(it->>'compra_item_id','')::uuid and compra_id = c.id;
    if ci.id is null then raise exception 'Ese producto no es de esta compra'; end if;
    cant := coalesce((it->>'cantidad')::numeric, 0);
    if cant <= 0 then raise exception 'La cantidad devuelta debe ser mayor a 0'; end if;
    select coalesce(sum(i.cantidad), 0) into ya from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
     where i.compra_item_id = ci.id and not d.anulado and d.id <> did;
    if cant > ci.cantidad - ya then raise exception 'Se quiere devolver % y solo quedan % de esa compra', cant, ci.cantidad - ya; end if;
    if coalesce((select cantidad from public.stock where producto_id = ci.producto_id and sucursal_id = c.sucursal_id), 0) < cant then
      raise exception 'No hay suficiente stock en la sucursal para devolver';
    end if;
    sers := array(select jsonb_array_elements_text(coalesce(it->'series','[]')));
    if exists (select 1 from public.productos where id = ci.producto_id and lleva_serie) then
      if coalesce(array_length(sers,1),0) <> cant then raise exception 'Indica la serie de cada unidad que se devuelve'; end if;
      foreach s in array sers loop
        update public.inventario_series set estado = 'baja', fecha_salida = now(), origen = coalesce(origen,'') || ' · devuelta al proveedor'
         where producto_id = ci.producto_id and nro_serie = s and estado = 'en_stock' and sucursal_id = c.sucursal_id;
        if not found then raise exception 'La serie % no está en el stock de la sucursal', s; end if;
      end loop;
    end if;
    perform public.mover_stock(ci.producto_id, c.sucursal_id, -cant, 'devolucion_proveedor', null, 'Devolución al proveedor · compra N° ' || c.numero);
    -- valor según la factura (con descuentos, con impuestos)
    unit := (ci.cantidad * ci.costo_unitario - ci.descuento) * (case when c.subtotal > 0 then (c.subtotal - c.descuento) / c.subtotal else 1 end) / ci.cantidad;
    imp := round(cant * unit, 2);
    insert into public.devolucion_items (devolucion_id, producto_id, compra_item_id, cantidad, importe, costo_unitario, reingresa, series)
    values (did, ci.producto_id, ci.id, cant, imp, coalesce(ci.costo_final, ci.costo_unitario), false, sers);
    total := total + imp;
  end loop;

  if v_forma = 'nota_credito' then
    saldo := c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id);
    if total > saldo then
      raise exception 'A este proveedor solo se le debe Bs % de esta compra: la devolución (Bs %) debe volver en dinero a una cuenta', saldo, total;
    end if;
  elsif v_forma = 'cuenta' then
    if not exists (select 1 from public.cuentas where id = nullif(p->>'cuenta_id','')::uuid and activa) then raise exception 'Elige la cuenta donde entra el dinero'; end if;
  end if;
  update public.devoluciones set monto = case when v_forma = 'ninguna' then 0 else total end,
         cuenta_id = case when v_forma = 'cuenta' then (p->>'cuenta_id')::uuid end
   where id = did;
  perform set_config('gasbol.dev_interno', '0', true);
  return did;
end $$;

-- Anular una devolución (socio o Contabilidad con permiso de modificar finanzas)
create or replace function public.anular_devolucion(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare d public.devoluciones; i public.devolucion_items; s text; o public.ordenes;
begin
  if not (public.es_socio() or public.puede('finanzas','editar')) then raise exception 'Solo un socio o Contabilidad anula devoluciones'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  select * into d from public.devoluciones where id = p_id for update;
  if d.id is null or d.anulado then raise exception 'La devolución no existe o ya está anulada'; end if;
  for i in select * from public.devolucion_items where devolucion_id = d.id and producto_id is not null loop
    if d.tipo = 'cliente' and i.reingresa then
      if coalesce((select cantidad from public.stock where producto_id = i.producto_id and sucursal_id = d.sucursal_id), 0) < i.cantidad then
        raise exception 'Ese producto ya no está en el stock: no se puede anular la devolución';
      end if;
      foreach s in array i.series loop
        update public.inventario_series set estado = 'salio', orden_id = d.orden_id, fecha_salida = now()
         where producto_id = i.producto_id and nro_serie = s and estado = 'en_stock';
        if not found then raise exception 'La serie % ya no está en stock', s; end if;
      end loop;
      perform public.mover_stock(i.producto_id, d.sucursal_id, -i.cantidad, 'anulacion', d.orden_id, 'Anulación de devolución N° ' || d.numero);
    elsif d.tipo = 'proveedor' then
      foreach s in array i.series loop
        update public.inventario_series set estado = 'en_stock', fecha_salida = null where producto_id = i.producto_id and nro_serie = s and estado = 'baja';
      end loop;
      perform public.mover_stock(i.producto_id, d.sucursal_id, i.cantidad, 'anulacion', null, 'Anulación de devolución N° ' || d.numero);
    end if;
  end loop;
  if d.caja_mov_id is not null then
    update public.caja_movimientos set anulado = true, motivo_anulacion = 'Anulación de devolución N° ' || d.numero || ': ' || btrim(p_motivo)
     where id = d.caja_mov_id and not anulado;
  end if;
  if d.tipo = 'cliente' and d.forma = 'saldo' then
    null;  -- el saldo vuelve solo (se calcula)
  end if;
  perform set_config('gasbol.dev_interno', '1', true);
  update public.devoluciones set anulado = true, motivo_anulacion = btrim(p_motivo), anulado_por = auth.uid() where id = d.id;
  perform set_config('gasbol.dev_interno', '0', true);
  if d.orden_id is not null then
    select * into o from public.ordenes where id = d.orden_id;
    if o.estado = 'cobrado' and public.saldo_cliente(o) > 0 then update public.ordenes set estado = 'terminado' where id = o.id; end if;
  end if;
end $$;

create or replace function public.devoluciones_lista(p_desde date, p_hasta date, p_sucursal uuid default null)
returns table (id uuid, numero bigint, fecha date, tipo text, sucursal text, referencia text, motivo text, forma text, monto numeric,
               importe numeric, detalle text, usuario text, anulado boolean, motivo_anulacion text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := public.fin_suc(p_sucursal);
begin
  if not (public.puede('finanzas') or public.puede('caja') or public.puede('compras')) then raise exception 'No tienes acceso a devoluciones'; end if;
  return query
  select d.id, d.numero, d.fecha, d.tipo, s.nombre,
         case when d.tipo = 'cliente' then 'Orden N° ' || o.numero || ' · ' || coalesce(cl.nombre, o.cliente_nombre, '')
              else 'Compra N° ' || c.numero || ' · ' || pr.nombre end,
         d.motivo, d.forma, d.monto,
         (select coalesce(sum(importe),0) from public.devolucion_items where devolucion_id = d.id),
         (select string_agg(coalesce(p.nombre, i.detalle) || case when i.cantidad > 0 then ' × ' || trim(to_char(i.cantidad, 'FM999990.##')) else '' end
                            || case when i.reingresa then ' (vuelve a stock)' else '' end, ', ')
            from public.devolucion_items i left join public.productos p on p.id = i.producto_id where i.devolucion_id = d.id),
         (select nombre from public.profiles where id = d.usuario), d.anulado, d.motivo_anulacion
    from public.devoluciones d join public.sucursales s on s.id = d.sucursal_id
    left join public.ordenes o on o.id = d.orden_id left join public.clientes cl on cl.id = o.cliente_id
    left join public.compras c on c.id = d.compra_id left join public.proveedores pr on pr.id = c.proveedor_id
   where d.fecha between p_desde and p_hasta and (suc is null or d.sucursal_id = suc)
   order by d.numero desc;
end $$;

-- Movimientos de cuentas del banco por devoluciones (entran/salen)
create or replace function public.movimientos_cuenta_extra7(p_cuenta uuid, p_desde date, p_hasta date)
returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
language sql stable security definer set search_path = public as $$
  select d.fecha, d.creado, case d.tipo when 'cliente' then 'devolucion_cliente' else 'devolucion_proveedor' end,
         'Devolución N° ' || d.numero || ' · ' || d.motivo,
         case when d.tipo = 'proveedor' then d.monto else 0 end, case when d.tipo = 'cliente' then d.monto else 0 end, d.id, false
    from public.devoluciones d
   where d.forma = 'cuenta' and not d.anulado and d.cuenta_id = p_cuenta and d.fecha between p_desde and p_hasta and d.monto > 0
$$;

-- ---------------------------------------------------------------------
-- 7. IMPUESTOS EN LAS VENTAS (precio con IVA e IT incluidos)
-- ---------------------------------------------------------------------
alter table public.ordenes add column if not exists con_factura boolean not null default false;
alter table public.ordenes add column if not exists nro_factura text;

create or replace function public.trg_ordenes_finanzas() returns trigger
language plpgsql as $$
begin
  if (new.credito is distinct from old.credito or new.credito_vence is distinct from old.credito_vence
      or new.con_factura is distinct from old.con_factura or new.nro_factura is distinct from old.nro_factura)
     and coalesce(current_setting('gasbol.fin_interno', true),'0') <> '1' then
    raise exception 'La factura y el crédito se marcan con su botón en la orden';
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_finanzas on public.ordenes;
create trigger trg_ordenes_finanzas before update on public.ordenes
  for each row execute function public.trg_ordenes_finanzas();

create or replace function public.marcar_factura(p_orden uuid, p_con_factura boolean, p_nro text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ordenes;
begin
  if not (public.puede('caja','editar') or public.puede('finanzas','editar')) then raise exception 'No tienes permiso'; end if;
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or o.anulado then raise exception 'Orden no encontrada o anulada'; end if;
  if not public.puede_sucursal(o.sucursal_id) then raise exception 'La orden es de otra sucursal'; end if;
  if p_con_factura and coalesce(btrim(p_nro),'') = '' then raise exception 'Escribe el número de factura'; end if;
  perform set_config('gasbol.fin_interno', '1', true);
  update public.ordenes set con_factura = p_con_factura, nro_factura = case when p_con_factura then btrim(p_nro) end where id = o.id;
  perform set_config('gasbol.fin_interno', '0', true);
end $$;

-- Impuestos de una orden facturada: monto facturado × (IVA + IT)
-- (el monto facturado llega con el archivo 13; si falta, se usa precio − devoluciones)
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

-- ---------------------------------------------------------------------
-- 8. CUENTAS POR COBRAR (ventas a crédito + saldos de clientes + programa)
-- ---------------------------------------------------------------------
create or replace function public.dar_credito(p_orden uuid, p_vence date, p_quitar boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ordenes;
begin
  if not (public.es_socio() or public.puede('finanzas','editar')) then raise exception 'Solo un socio o Contabilidad autoriza ventas a crédito'; end if;
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or o.anulado then raise exception 'Orden no encontrada o anulada'; end if;
  if p_quitar then
    if o.estado = 'entregado' and public.saldo_cliente(o) > 0 then raise exception 'La orden ya se entregó con saldo: el crédito no se puede quitar'; end if;
  elsif p_vence is null or p_vence < public.hoy_bo() then raise exception 'Indica la fecha en que el cliente debe pagar';
  end if;
  perform set_config('gasbol.fin_interno', '1', true);
  update public.ordenes set credito = not p_quitar, credito_vence = case when p_quitar then null else p_vence end,
         credito_por = case when p_quitar then null else auth.uid() end where id = o.id;
  perform set_config('gasbol.fin_interno', '0', true);
end $$;

create or replace function public.tramo_antiguedad(p_dias int) returns text
language sql immutable as $$
  select case when p_dias <= 0 then 'Por vencer' when p_dias <= 30 then '1 a 30 días' when p_dias <= 60 then '31 a 60 días'
              when p_dias <= 90 then '61 a 90 días' else 'Más de 90 días' end
$$;

create or replace function public.cxc_lista(p_sucursal uuid default null)
returns table (tipo text, ref_id uuid, numero bigint, sucursal text, deudor text, telefono text, detalle text, fecha date, vence date,
               total numeric, cobrado numeric, saldo numeric, dias int, tramo text, credito boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := public.fin_suc(p_sucursal); hoy date := public.hoy_bo(); cfg public.configuracion;
begin
  if not (public.puede('finanzas') or public.puede('caja')) then raise exception 'No tienes acceso a cuentas por cobrar'; end if;
  select * into cfg from public.configuracion where id = 1;
  return query
  select 'cliente', o.id, o.numero, s.nombre, coalesce(cl.nombre, o.cliente_nombre, 'Cliente'), cl.whatsapp,
         coalesce(v.placa || ' · ', '') || coalesce(o.servicios_texto, case when o.tipo = 'venta' then 'Venta' else 'Orden' end),
         coalesce(o.fecha_terminado, o.fecha_recibido)::date,
         coalesce(o.credito_vence, coalesce(o.fecha_terminado, o.fecha_recibido)::date + cfg.dias_credito_cliente),
         o.precio - case when o.es_programa then o.monto_programa else 0 end - public.credito_devoluciones(o.id),
         o.pagado, public.saldo_cliente(o),
         hoy - coalesce(o.credito_vence, coalesce(o.fecha_terminado, o.fecha_recibido)::date + cfg.dias_credito_cliente),
         public.tramo_antiguedad(hoy - coalesce(o.credito_vence, coalesce(o.fecha_terminado, o.fecha_recibido)::date + cfg.dias_credito_cliente)),
         o.credito
    from public.ordenes o join public.sucursales s on s.id = o.sucursal_id
    left join public.clientes cl on cl.id = o.cliente_id left join public.vehiculos v on v.id = o.vehiculo_id
   where not o.anulado and o.estado in ('terminado','enviado_programa','cobrado','entregado') and public.saldo_cliente(o) > 0
     and (suc is null or o.sucursal_id = suc)
  union all
  select 'programa', pc.id, o.numero, s.nombre, 'Programa del gobierno', null::text,
         coalesce(v.placa || ' · ', '') || coalesce(o.servicios_texto, 'Orden') || case when pc.estado = 'observado' then ' (observado)' else '' end,
         pc.fecha_envio, pc.fecha_envio + cfg.dias_pago_programa, pc.monto, 0::numeric, pc.monto,
         hoy - (pc.fecha_envio + cfg.dias_pago_programa), public.tramo_antiguedad(hoy - (pc.fecha_envio + cfg.dias_pago_programa)), false
    from public.programa_cobros pc join public.ordenes o on o.id = pc.orden_id join public.sucursales s on s.id = o.sucursal_id
    left join public.vehiculos v on v.id = o.vehiculo_id
   where pc.estado in ('enviado','observado') and (suc is null or o.sucursal_id = suc)
  order by 13 desc;
end $$;

-- ---------------------------------------------------------------------
-- 9. CUENTAS POR PAGAR (compras con saldo)
-- ---------------------------------------------------------------------
create or replace function public.cxp_lista(p_sucursal uuid default null)
returns table (compra_id uuid, numero bigint, sucursal text, proveedor_id uuid, proveedor text, nro_factura text, fecha date, vence date,
               total numeric, pagado numeric, notas_credito numeric, saldo numeric, dias int, tramo text, forma_pago text, estado text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := public.fin_suc(p_sucursal); hoy date := public.hoy_bo();
begin
  if not (public.puede('finanzas') or public.puede('compras')) then raise exception 'No tienes acceso a cuentas por pagar'; end if;
  return query
  select c.id, c.numero, s.nombre, pr.id, pr.nombre, c.nro_factura, coalesce(c.fecha_factura, c.fecha),
         coalesce(c.fecha_vencimiento, c.fecha_pago_prevista, c.fecha), c.monto_total, public.pagado_compra(c.id), public.credito_compra(c.id),
         c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id),
         hoy - coalesce(c.fecha_vencimiento, c.fecha_pago_prevista, c.fecha),
         public.tramo_antiguedad(hoy - coalesce(c.fecha_vencimiento, c.fecha_pago_prevista, c.fecha)), c.forma_pago, c.estado
    from public.compras c join public.sucursales s on s.id = c.sucursal_id join public.proveedores pr on pr.id = c.proveedor_id
   where c.estado = 'aprobada' and c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id) > 0
     and (suc is null or c.sucursal_id = suc)
   order by 13 desc;
end $$;

create or replace function public.proveedores_resumen()
returns table (id uuid, nombre text, razon_social text, nit text, direccion text, telefono text, contacto text, correo text,
               condicion_pago text, dias_credito int, notas text, activo boolean, compras int, comprado numeric, saldo numeric,
               vencido numeric, ultima_compra date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare hoy date := public.hoy_bo(); suc uuid := public.fin_suc(null);
begin
  if not (public.puede('compras') or public.puede('finanzas')) then raise exception 'No tienes acceso a proveedores'; end if;
  return query
  select p.id, p.nombre, p.razon_social, p.nit, p.direccion, p.telefono, p.contacto, p.correo, p.condicion_pago, p.dias_credito, p.notas, p.activo,
         count(c.id)::int, coalesce(sum(c.monto_total), 0),
         coalesce(sum(c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id)), 0),
         coalesce(sum(c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id))
                  filter (where coalesce(c.fecha_vencimiento, c.fecha_pago_prevista, c.fecha) < hoy), 0),
         max(c.fecha)
    from public.proveedores p
    left join public.compras c on c.proveedor_id = p.id and c.estado = 'aprobada' and (suc is null or c.sucursal_id = suc)
   group by p.id
   order by p.activo desc, p.nombre;
end $$;

create or replace function public.proveedor_historial(p_proveedor uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare suc uuid := public.fin_suc(null);
begin
  if not (public.puede('compras') or public.puede('finanzas')) then raise exception 'No tienes acceso a proveedores'; end if;
  return jsonb_build_object(
    'compras', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'numero', c.numero, 'fecha', c.fecha, 'factura', c.nro_factura,
                  'tipo', c.tipo, 'estado', c.estado, 'total', c.monto_total, 'pagado', public.pagado_compra(c.id),
                  'notas', public.credito_compra(c.id), 'saldo', c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id),
                  'vence', coalesce(c.fecha_vencimiento, c.fecha_pago_prevista)) order by c.numero desc)
              from public.compras c where c.proveedor_id = p_proveedor and (suc is null or c.sucursal_id = suc)), '[]'),
    'pagos', coalesce((select jsonb_agg(jsonb_build_object('fecha', e.fecha, 'compra', c.numero, 'monto', e.monto, 'origen', e.origen,
                  'referencia', e.referencia, 'anulado', e.anulado) order by e.fecha desc)
              from public.pagos_egresos e join public.compras c on c.id = e.compra_id
             where c.proveedor_id = p_proveedor and (suc is null or c.sucursal_id = suc)), '[]'),
    'devoluciones', coalesce((select jsonb_agg(jsonb_build_object('numero', d.numero, 'fecha', d.fecha, 'compra', c.numero, 'monto', d.monto,
                  'forma', d.forma, 'motivo', d.motivo, 'anulado', d.anulado) order by d.numero desc)
              from public.devoluciones d join public.compras c on c.id = d.compra_id
             where c.proveedor_id = p_proveedor and (suc is null or c.sucursal_id = suc)), '[]'));
end $$;

-- Lista de compras con datos de factura y saldo real (reemplaza a compras_lista en la pantalla)
create or replace function public.compras_lista2(p_sucursal uuid default null)
returns table (id uuid, numero bigint, fecha date, sucursal_id uuid, sucursal text, proveedor_id uuid, proveedor text, tipo text, concepto text,
               detalle text, monto_total numeric, pagado numeric, notas_credito numeric, saldo numeric, fecha_pago_prevista date, estado text,
               necesita_dos boolean, aprobado1 text, aprobado2 text, recibida boolean, registrado_por text, motivo text, comprobante text,
               aprobado1_id uuid, con_factura boolean, nro_factura text, fecha_factura date, fecha_vencimiento date, forma_pago text,
               descuento numeric, credito_fiscal numeric, devuelto numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
begin
  if not public.puede('compras') then raise exception 'No tienes acceso a compras'; end if;
  return query
  select c.id, c.numero, c.fecha, c.sucursal_id, s.nombre, pr.id, pr.nombre, c.tipo,
         (select g.nombre || ' · ' || gc.nombre from public.gasto_conceptos gc join public.gasto_grupos g on g.id = gc.grupo_id where gc.id = c.concepto_id),
         c.detalle, c.monto_total, public.pagado_compra(c.id), public.credito_compra(c.id),
         c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id),
         c.fecha_pago_prevista, c.estado, c.necesita_dos,
         (select nombre from public.profiles where id = c.aprobado1), (select nombre from public.profiles where id = c.aprobado2),
         c.recibida, (select nombre from public.profiles where id = c.registrado_por), c.motivo, c.comprobante, c.aprobado1,
         c.con_factura, c.nro_factura, c.fecha_factura, c.fecha_vencimiento, c.forma_pago, c.descuento, c.credito_fiscal,
         public.devuelto_compra(c.id)
    from public.compras c join public.sucursales s on s.id = c.sucursal_id join public.proveedores pr on pr.id = c.proveedor_id
   where suc is null or c.sucursal_id = suc
   order by c.numero desc;
end $$;

-- ---------------------------------------------------------------------
-- 10. PRESUPUESTO Y GASTO REAL
-- ---------------------------------------------------------------------
-- Monto real de un gasto fijo en un mes (ej.: la factura de luz llegó por Bs 380 y no por los 350 presupuestados)
create table if not exists public.gastos_fijos_reales (
  id             uuid primary key default gen_random_uuid(),
  gasto_fijo_id  uuid not null references public.gastos_fijos(id),
  mes            date not null,
  monto          numeric(12,2) not null check (monto >= 0),
  nota           text,
  usuario        uuid default auth.uid() references auth.users(id),
  creado         timestamptz not null default now(),
  unique (gasto_fijo_id, mes)
);

create or replace function public.monto_gasto_mes(p_gasto uuid, p_mes date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select monto from public.gastos_fijos_reales where gasto_fijo_id = p_gasto and mes = date_trunc('month', p_mes)::date),
                  (select monto_mensual from public.gastos_fijos where id = p_gasto))
$$;

create or replace function public.cargar_gasto_real(p_gasto uuid, p_mes date, p_monto numeric, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_mes)::date;
begin
  if not (public.es_socio() or public.puede('finanzas','editar')) then raise exception 'No tienes permiso'; end if;
  if p_monto is null or p_monto < 0 then raise exception 'Escribe el monto real'; end if;
  if p_monto < public.pagado_gasto_fijo(p_gasto, m) then raise exception 'Ya se pagó más que ese monto en ese mes'; end if;
  insert into public.gastos_fijos_reales (gasto_fijo_id, mes, monto, nota) values (p_gasto, m, round(p_monto, 2), nullif(btrim(p_nota),''))
  on conflict (gasto_fijo_id, mes) do update set monto = excluded.monto, nota = excluded.nota, usuario = auth.uid(), creado = now();
end $$;

-- Gastos fijos de un mes: presupuesto, monto real cargado y lo pagado
create or replace function public.gastos_fijos_vs_real(p_mes date)
returns table (id uuid, sucursal text, grupo text, concepto text, detalle text, presupuesto numeric, monto_real numeric, pagado numeric, nota text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare ini date := date_trunc('month', p_mes)::date; fin date := (date_trunc('month', p_mes) + interval '1 month - 1 day')::date;
  suc uuid := public.fin_suc(null);
begin
  if not (public.es_socio() or public.puede('finanzas')) then raise exception 'No tienes acceso a los gastos fijos'; end if;
  return query
  select g.id, coalesce(s.nombre, 'General'), gr.nombre, gc.nombre, g.detalle, g.monto_mensual, r.monto, public.pagado_gasto_fijo(g.id, ini), r.nota
    from public.gastos_fijos g join public.gasto_conceptos gc on gc.id = g.concepto_id join public.gasto_grupos gr on gr.id = gc.grupo_id
    left join public.sucursales s on s.id = g.sucursal_id
    left join public.gastos_fijos_reales r on r.gasto_fijo_id = g.id and r.mes = ini
   where g.vigente_desde <= fin and (g.vigente_hasta is null or g.vigente_hasta >= ini)
     and (suc is null or g.sucursal_id = suc or g.sucursal_id is null)
   order by coalesce(s.nombre, 'General'), gr.nombre, gc.nombre;
end $$;

-- Presupuesto adicional por grupo de gasto (gastos variables: caja chica, compras de gasto, etc.)
create table if not exists public.presupuestos (
  id           uuid primary key default gen_random_uuid(),
  mes          date not null,
  sucursal_id  uuid references public.sucursales(id),      -- null = general
  grupo_id     uuid not null references public.gasto_grupos(id),
  monto        numeric(12,2) not null check (monto >= 0),
  nota         text,
  usuario      uuid default auth.uid() references auth.users(id),
  creado       timestamptz not null default now()
);
create unique index if not exists presupuestos_unico on public.presupuestos
  (mes, coalesce(sucursal_id, '00000000-0000-0000-0000-000000000000'::uuid), grupo_id);

create or replace function public.guardar_presupuesto(p_mes date, p_sucursal uuid, p_grupo uuid, p_monto numeric, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_mes)::date;
begin
  if not (public.es_socio() or public.puede('finanzas','editar')) then raise exception 'No tienes permiso para el presupuesto'; end if;
  if p_monto is null or p_monto < 0 then raise exception 'El monto no puede ser negativo'; end if;
  update public.presupuestos set monto = round(p_monto, 2), nota = nullif(btrim(p_nota),''), usuario = auth.uid(), creado = now()
   where mes = m and sucursal_id is not distinct from p_sucursal and grupo_id = p_grupo;
  if not found then
    insert into public.presupuestos (mes, sucursal_id, grupo_id, monto, nota) values (m, p_sucursal, p_grupo, round(p_monto, 2), nullif(btrim(p_nota),''));
  end if;
end $$;

create or replace function public.copiar_presupuesto(p_mes date) returns int
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_mes)::date; n int;
begin
  if not (public.es_socio() or public.puede('finanzas','editar')) then raise exception 'No tienes permiso para el presupuesto'; end if;
  insert into public.presupuestos (mes, sucursal_id, grupo_id, monto, nota)
  select m, a.sucursal_id, a.grupo_id, a.monto, a.nota from public.presupuestos a
   where a.mes = (m - interval '1 month')::date
     and not exists (select 1 from public.presupuestos b where b.mes = m and b.sucursal_id is not distinct from a.sucursal_id and b.grupo_id = a.grupo_id);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- 11. REPARTO DE GASTOS COMPARTIDOS (con datos reales)
--     ventas: según lo vendido por cada sucursal en el periodo
--     unidades: según los servicios y productos vendidos
--     gastos_propios: según los gastos fijos propios de cada sucursal
--     Si no hay datos en el periodo, partes iguales.
-- ---------------------------------------------------------------------
create or replace function public.reparto_sucursal(p_sucursal uuid, p_desde date, p_hasta date) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare base text; mio numeric; tot numeric; n int;
begin
  select base_reparto into base from public.configuracion where id = 1;
  select count(*) into n from public.sucursales where activa;
  if not exists (select 1 from public.sucursales where id = p_sucursal and activa) then return 0; end if;
  if base = 'gastos_propios' then
    select coalesce(sum(monto_mensual) filter (where sucursal_id = p_sucursal), 0), coalesce(sum(monto_mensual), 0) into mio, tot
      from public.gastos_fijos g where sucursal_id in (select id from public.sucursales where activa)
       and vigente_desde <= p_hasta and (vigente_hasta is null or vigente_hasta >= p_desde);
  elsif base = 'unidades' then
    select coalesce(sum(u) filter (where sucursal_id = p_sucursal), 0), coalesce(sum(u), 0) into mio, tot from (
      select o.sucursal_id, (select count(*) from public.orden_servicios x where x.orden_id = o.id and not x.anulado)
             + coalesce((select sum(cantidad) from public.orden_repuestos x where x.orden_id = o.id and not x.anulado and x.vendido), 0) as u
        from public.ordenes o
       where not o.anulado and o.estado not in ('recibido','en_trabajo') and o.fecha_terminado::date between p_desde and p_hasta
         and o.sucursal_id in (select id from public.sucursales where activa)) t;
  else
    select coalesce(sum(o.precio) filter (where o.sucursal_id = p_sucursal), 0), coalesce(sum(o.precio), 0) into mio, tot
      from public.ordenes o
     where not o.anulado and o.estado not in ('recibido','en_trabajo') and o.fecha_terminado::date between p_desde and p_hasta
       and o.sucursal_id in (select id from public.sucursales where activa);
  end if;
  if coalesce(tot, 0) > 0 then return mio / tot; end if;
  return 1.0 / greatest(n, 1);
end $$;

-- ---------------------------------------------------------------------
-- 12. GASTOS DEL PERIODO CLASIFICADOS (base de todos los reportes)
--     clase: operativo | inventario (pago de mercadería) | impuestos (pagos al SIN) | devolucion
--     sucursal_id null = gasto general (se reparte)
-- ---------------------------------------------------------------------
create or replace function public.egresos_periodo(p_desde date, p_hasta date)
returns table (fecha date, sucursal_id uuid, clase text, origen text, grupo_id uuid, grupo text, concepto text, detalle text, monto numeric)
language sql stable security definer set search_path = public as $$
  select m.fecha, m.sucursal_id,
         case when g.nombre = 'Devoluciones' then 'devolucion' when c.nombre = 'Impuestos nacionales (SIN)' then 'impuestos' else 'operativo' end,
         case m.tipo when 'gasto_caja_chica' then 'Caja chica' when 'pago_efectivo' then 'Pago en efectivo' else 'Pago por QR' end,
         g.id, coalesce(g.nombre, 'Sin grupo'), coalesce(c.nombre, 'Sin concepto'), m.concepto, m.monto
    from public.caja_movimientos m
    left join public.gasto_conceptos c on c.id = m.concepto_id left join public.gasto_grupos g on g.id = c.grupo_id
   where m.tipo in ('gasto_caja_chica','pago_efectivo','pago_qr') and not m.anulado and m.fecha between p_desde and p_hasta
  union all
  select e.fecha, co.sucursal_id,
         case when co.tipo = 'inventario' then 'inventario' when c.nombre = 'Impuestos nacionales (SIN)' then 'impuestos' else 'operativo' end,
         'Pago a proveedor (banco)', g.id, coalesce(g.nombre, 'Compras de inventario'), coalesce(c.nombre, 'Mercadería'),
         'Compra N° ' || co.numero || ' · ' || pr.nombre, e.monto
    from public.pagos_egresos e join public.compras co on co.id = e.compra_id join public.proveedores pr on pr.id = co.proveedor_id
    left join public.gasto_conceptos c on c.id = co.concepto_id left join public.gasto_grupos g on g.id = c.grupo_id
   where e.tipo = 'compra' and e.origen = 'cuenta' and not e.anulado and e.fecha between p_desde and p_hasta
  union all
  select e.fecha, gf.sucursal_id, case when c.nombre = 'Impuestos nacionales (SIN)' then 'impuestos' else 'operativo' end,
         'Gasto fijo (banco)', g.id, g.nombre, c.nombre, coalesce(gf.detalle, c.nombre) || ' · ' || to_char(e.mes, 'MM/YYYY'), e.monto
    from public.pagos_egresos e join public.gastos_fijos gf on gf.id = e.gasto_fijo_id
    join public.gasto_conceptos c on c.id = gf.concepto_id join public.gasto_grupos g on g.id = c.grupo_id
   where e.tipo = 'gasto_fijo' and e.origen = 'cuenta' and not e.anulado and e.fecha between p_desde and p_hasta
  union all
  select l.fecha_pago, pe.sucursal_id, 'operativo', 'Sueldo (banco)',
         (select id from public.gasto_grupos where nombre = 'Personal'), 'Personal', 'Sueldos', pe.nombre || ' · ' || to_char(l.mes, 'MM/YYYY'), l.a_pagar
    from public.liquidaciones l join public.personal pe on pe.id = l.personal_id
   where l.estado = 'pagada' and l.origen = 'cuenta' and l.a_pagar > 0 and l.fecha_pago between p_desde and p_hasta
  union all
  select a.fecha, pe.sucursal_id, 'operativo', 'Adelanto (banco)',
         (select id from public.gasto_grupos where nombre = 'Personal'), 'Personal', 'Adelanto de sueldo', pe.nombre, a.monto
    from public.adelantos a join public.personal pe on pe.id = a.personal_id
   where a.origen = 'cuenta' and not a.anulado and a.fecha between p_desde and p_hasta
  union all
  select d.fecha, d.sucursal_id, 'devolucion', 'Devolución (banco)', null, 'Devoluciones', 'Devolución a cliente', 'Devolución N° ' || d.numero, d.monto
    from public.devoluciones d
   where d.tipo = 'cliente' and d.forma = 'cuenta' and not d.anulado and d.fecha between p_desde and p_hasta
$$;
revoke execute on function public.egresos_periodo(date, date) from public, anon, authenticated;

-- Gastos operativos de una sucursal (sus gastos + su parte de los generales)
create or replace function public.gastos_operativos_suc(p_desde date, p_hasta date, p_sucursal uuid)
returns table (grupo_id uuid, grupo text, concepto text, propio numeric, compartido numeric)
language sql stable security definer set search_path = public as $$
  select grupo_id, grupo, concepto,
         coalesce(sum(monto) filter (where sucursal_id = p_sucursal), 0),
         round(coalesce(sum(monto) filter (where sucursal_id is null), 0) * public.reparto_sucursal(p_sucursal, p_desde, p_hasta), 2)
    from public.egresos_periodo(p_desde, p_hasta)
   where clase = 'operativo' and (sucursal_id = p_sucursal or sucursal_id is null)
   group by grupo_id, grupo, concepto
$$;
revoke execute on function public.gastos_operativos_suc(date, date, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 13. LÍNEAS DE VENTA (cada servicio y cada producto vendido)
--     Base de la rentabilidad: precio, devoluciones, impuestos y costo por línea.
--     El costo de los repuestos que no se venden aparte (van dentro del servicio)
--     se carga a los servicios de esa orden según su precio.
-- ---------------------------------------------------------------------
create or replace function public.lineas_venta(p_desde date, p_hasta date)
returns table (orden_id uuid, numero bigint, fecha date, sucursal_id uuid, clase text, item_id uuid, item text,
               cliente_clave text, cliente text, canal text, tecnico_id uuid, unidades numeric, ventas numeric,
               devoluciones numeric, impuestos numeric, costo numeric)
language sql stable security definer set search_path = public as $$
  with cfg as (select (iva_pct + it_pct) / 100 as tasa from public.configuracion where id = 1),
  ords as (
    select o.*, coalesce(o.fecha_terminado, o.fecha_recibido)::date as f,
           coalesce((select sum(precio) from public.orden_servicios x where x.orden_id = o.id and not x.anulado), 0) as serv_total,
           coalesce((select sum(cantidad * costo_unitario) from public.orden_repuestos x where x.orden_id = o.id and not x.anulado and not x.vendido), 0) as costo_interno,
           (select count(*) from public.orden_servicios x where x.orden_id = o.id and not x.anulado) as n_serv,
           coalesce((select sum(i.importe) from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
                      where d.orden_id = o.id and not d.anulado and i.producto_id is null), 0) as dev_serv
      from public.ordenes o
     where not o.anulado and o.estado not in ('recibido','en_trabajo')
       and coalesce(o.fecha_terminado, o.fecha_recibido)::date between p_desde and p_hasta),
  lin as (
    select o.id as orden_id, o.numero, o.f, o.sucursal_id, 'servicio'::text as clase, s.servicio_id as item_id, sv.nombre as item,
           o.cliente_id, o.cliente_nombre, o.es_programa, o.tecnico_id, o.con_factura,
           1::numeric as unidades, s.precio as ventas,
           case when o.serv_total > 0 then o.dev_serv * s.precio / o.serv_total else 0 end as dev,
           case when o.serv_total > 0 then o.costo_interno * s.precio / o.serv_total else o.costo_interno / greatest(o.n_serv, 1) end as costo
      from ords o join public.orden_servicios s on s.orden_id = o.id and not s.anulado join public.servicios sv on sv.id = s.servicio_id
    union all
    select o.id, o.numero, o.f, o.sucursal_id, 'producto', r.producto_id, p.nombre, o.cliente_id, o.cliente_nombre, o.es_programa, o.tecnico_id, o.con_factura,
           sum(r.cantidad), sum(r.cantidad * r.precio_unitario),
           coalesce((select sum(i.importe) from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
                      where d.orden_id = o.id and not d.anulado and i.producto_id = r.producto_id), 0),
           sum(r.cantidad * r.costo_unitario)
             - coalesce((select sum(i.cantidad * i.costo_unitario) from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id
                          where d.orden_id = o.id and not d.anulado and i.producto_id = r.producto_id and i.reingresa), 0)
      from ords o join public.orden_repuestos r on r.orden_id = o.id and not r.anulado and r.vendido join public.productos p on p.id = r.producto_id
     group by o.id, o.numero, o.f, o.sucursal_id, r.producto_id, p.nombre, o.cliente_id, o.cliente_nombre, o.es_programa, o.tecnico_id, o.con_factura
    union all   -- órdenes sin servicios con repuestos internos (caso raro): el costo queda en la orden
    select o.id, o.numero, o.f, o.sucursal_id, 'servicio', null, 'Repuestos sin servicio', o.cliente_id, o.cliente_nombre, o.es_programa, o.tecnico_id, o.con_factura,
           0, 0, 0, o.costo_interno
      from ords o where o.n_serv = 0 and o.costo_interno > 0
  )
  select l.orden_id, l.numero, l.f, l.sucursal_id, l.clase, l.item_id, l.item,
         coalesce(l.cliente_id::text, 'mostrador'), coalesce(c.nombre, l.cliente_nombre, 'Cliente de mostrador'),
         case when l.es_programa then 'Programa del gobierno' else 'Particular' end, l.tecnico_id,
         l.unidades, round(l.ventas, 2), round(l.dev, 2),
         round(case when l.con_factura then (l.ventas - l.dev) * (select tasa from cfg) else 0 end, 2),
         round(l.costo, 2)
    from lin l left join public.clientes c on c.id = l.cliente_id
$$;
revoke execute on function public.lineas_venta(date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 14. RENTABILIDAD Y RANKINGS
--     agrupar: item | producto | servicio | cliente | canal | tecnico | sucursal | orden
--     Utilidad bruta = ventas − devoluciones − impuestos − costo
--     Gasto asignado = gastos operativos de la sucursal × (unidades de la línea ÷ unidades de la sucursal)
--     La suma de "utilidad después de gastos" de todas las líneas = utilidad operativa del estado de resultados.
-- ---------------------------------------------------------------------
create or replace function public.rentabilidad(p_desde date, p_hasta date, p_sucursal uuid default null, p_agrupar text default 'item')
returns table (clave text, nombre text, clase text, unidades numeric, ventas numeric, devoluciones numeric, impuestos numeric,
               ventas_netas numeric, costo numeric, utilidad_bruta numeric, margen_bruto numeric, gasto_asignado numeric,
               utilidad numeric, margen numeric, ordenes int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := public.fin_suc(p_sucursal);
begin
  if not public.puede('rentabilidad') then raise exception 'No tienes acceso a rentabilidad'; end if;
  return query
  with l as (select * from public.lineas_venta(p_desde, p_hasta) x where suc is null or x.sucursal_id = suc),
  u as (select sucursal_id, sum(unidades) as uds from l group by sucursal_id),
  g as (select s.id as sucursal_id, coalesce((select sum(propio + compartido) from public.gastos_operativos_suc(p_desde, p_hasta, s.id)), 0) as gasto
          from public.sucursales s where suc is null or s.id = suc),
  la as (select l.*, case when u.uds > 0 then g.gasto * l.unidades / u.uds else 0 end as asignado
           from l join u on u.sucursal_id = l.sucursal_id join g on g.sucursal_id = l.sucursal_id),
  k as (select case p_agrupar
                 when 'producto' then la.item_id::text when 'servicio' then la.item_id::text when 'item' then la.clase || ':' || coalesce(la.item_id::text, '-')
                 when 'cliente' then la.cliente_clave when 'canal' then la.canal when 'tecnico' then coalesce(la.tecnico_id::text, 'sin')
                 when 'sucursal' then la.sucursal_id::text when 'orden' then la.orden_id::text end as clave,
               case p_agrupar
                 when 'cliente' then la.cliente when 'canal' then la.canal
                 when 'tecnico' then coalesce((select nombre from public.profiles where id = la.tecnico_id), 'Sin técnico')
                 when 'sucursal' then (select nombre from public.sucursales where id = la.sucursal_id)
                 when 'orden' then 'Orden N° ' || la.numero || ' · ' || la.cliente
                 else la.item end as nombre,
               case when p_agrupar in ('item','producto','servicio') then la.clase end as kclase, la.*
          from la
         where p_agrupar not in ('producto','servicio') or la.clase = p_agrupar)
  select k.clave, max(k.nombre), max(k.kclase), sum(k.unidades), sum(k.ventas), sum(k.devoluciones), sum(k.impuestos),
         sum(k.ventas - k.devoluciones - k.impuestos), sum(k.costo),
         sum(k.ventas - k.devoluciones - k.impuestos - k.costo),
         case when sum(k.ventas - k.devoluciones - k.impuestos) > 0
              then round(100 * sum(k.ventas - k.devoluciones - k.impuestos - k.costo) / sum(k.ventas - k.devoluciones - k.impuestos), 1) end,
         round(sum(k.asignado), 2),
         round(sum(k.ventas - k.devoluciones - k.impuestos - k.costo - k.asignado), 2),
         case when sum(k.ventas - k.devoluciones - k.impuestos) > 0
              then round(100 * sum(k.ventas - k.devoluciones - k.impuestos - k.costo - k.asignado) / sum(k.ventas - k.devoluciones - k.impuestos), 1) end,
         count(distinct k.orden_id)::int
    from k group by k.clave
  union all   -- gastos de una sucursal que no vendió nada en el periodo (no hay a quién asignarlos)
  select 'sin_ventas', 'Gastos de ' || s.nombre || ' (sin ventas en el periodo)', null, 0, 0, 0, 0, 0, 0, 0, null,
         round(g.gasto, 2), -round(g.gasto, 2), null, 0
    from g join public.sucursales s on s.id = g.sucursal_id
   where g.gasto <> 0 and not exists (select 1 from u where u.sucursal_id = g.sucursal_id and u.uds > 0)
     and p_agrupar not in ('producto','servicio')
   order by 13 desc;
end $$;

-- ---------------------------------------------------------------------
-- 15. ESTADO DE RESULTADOS (ventas cuando se terminan; gastos cuando se pagan)
-- ---------------------------------------------------------------------
create or replace function public.estado_resultados(p_desde date, p_hasta date, p_sucursal uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  suc uuid := public.fin_suc(p_sucursal);
  v numeric; d numeric; imp numeric; c numeric; ordn int; uds numeric; gastos jsonb; gt numeric; cfg public.configuracion;
  iva numeric; it numeric; vp numeric; vpar numeric;
begin
  if not public.puede('rentabilidad') then raise exception 'No tienes acceso a los reportes financieros'; end if;
  select * into cfg from public.configuracion where id = 1;
  select coalesce(sum(ventas),0), coalesce(sum(devoluciones),0), coalesce(sum(impuestos),0), coalesce(sum(costo),0),
         count(distinct orden_id), coalesce(sum(unidades),0),
         coalesce(sum(ventas - devoluciones) filter (where canal = 'Programa del gobierno'),0),
         coalesce(sum(ventas - devoluciones) filter (where canal = 'Particular'),0)
    into v, d, imp, c, ordn, uds, vp, vpar
    from public.lineas_venta(p_desde, p_hasta) where suc is null or sucursal_id = suc;
  iva := round(case when cfg.iva_pct + cfg.it_pct > 0 then imp * cfg.iva_pct / (cfg.iva_pct + cfg.it_pct) else 0 end, 2);
  it := imp - iva;
  select coalesce(jsonb_agg(jsonb_build_object('grupo', grupo, 'monto', monto) order by monto desc), '[]'), coalesce(sum(monto), 0)
    into gastos, gt
    from (select grupo, round(sum(propio + compartido), 2) as monto
            from public.sucursales s, lateral public.gastos_operativos_suc(p_desde, p_hasta, s.id)
           where suc is null or s.id = suc
           group by grupo having round(sum(propio + compartido), 2) <> 0) t;
  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta, 'ordenes', ordn, 'unidades', uds,
    'ventas', v, 'ventas_programa', vp, 'ventas_particular', vpar, 'devoluciones', d,
    'iva', iva, 'it', it, 'impuestos', imp, 'ventas_netas', v - d - imp,
    'costo_ventas', c, 'utilidad_bruta', v - d - imp - c,
    'margen_bruto', case when v - d - imp > 0 then round(100 * (v - d - imp - c) / (v - d - imp), 1) end,
    'gastos', gastos, 'gastos_total', gt,
    'utilidad_operativa', v - d - imp - c - gt,
    'margen_operativo', case when v - d - imp > 0 then round(100 * (v - d - imp - c - gt) / (v - d - imp), 1) end,
    'punto_equilibrio', case when v - d - imp > 0 and (v - d - imp - c) > 0 then round(gt / ((v - d - imp - c) / (v - d - imp)), 2) end);
end $$;

-- ---------------------------------------------------------------------
-- 16. FLUJO DE DINERO REAL DEL PERIODO (lo que entró y salió)
-- ---------------------------------------------------------------------
create or replace function public.flujo_real(p_desde date, p_hasta date, p_sucursal uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare suc uuid := public.fin_suc(p_sucursal); ent jsonb; sal jsonb; te numeric; ts numeric;
begin
  if not public.puede('rentabilidad') then raise exception 'No tienes acceso a los reportes financieros'; end if;
  with e as (
    select case forma when 'efectivo' then 'Cobros a clientes · efectivo' when 'qr' then 'Cobros a clientes · QR' else 'Cobros a clientes · depósito' end as concepto, monto
      from public.pagos where not anulado and fecha between p_desde and p_hasta and (suc is null or sucursal_id = suc)
    union all
    select 'Pagos del programa del gobierno', pp.monto * coalesce(case when suc is null then 1 end,
             (select coalesce(sum(pc.monto) filter (where o.sucursal_id = suc), 0) / nullif(sum(pc.monto), 0)
                from public.programa_cobros pc join public.ordenes o on o.id = pc.orden_id where pc.pago_id = pp.id), 0)
      from public.programa_pagos pp where not pp.anulado and pp.fecha between p_desde and p_hasta
    union all
    select 'Devoluciones de proveedores (banco)', monto from public.devoluciones
     where tipo = 'proveedor' and forma = 'cuenta' and not anulado and fecha between p_desde and p_hasta and (suc is null or sucursal_id = suc))
  select coalesce(jsonb_agg(jsonb_build_object('concepto', concepto, 'monto', m) order by m desc), '[]'), coalesce(sum(m), 0) into ent, te
    from (select concepto, round(sum(monto), 2) as m from e group by concepto having sum(monto) <> 0) t;

  select coalesce(jsonb_agg(jsonb_build_object('concepto', concepto, 'monto', m) order by m desc), '[]'), coalesce(sum(m), 0) into sal, ts
    from (select case clase when 'inventario' then 'Compras de mercadería' when 'impuestos' then 'Impuestos pagados'
                            when 'devolucion' then 'Devoluciones a clientes' else grupo end as concepto,
                 round(sum(monto * case when suc is null or sucursal_id = suc then 1 when sucursal_id is null then public.reparto_sucursal(suc, p_desde, p_hasta) else 0 end), 2) as m
            from public.egresos_periodo(p_desde, p_hasta) group by 1) t where m <> 0;
  return jsonb_build_object('entradas', ent, 'total_entradas', te, 'salidas', sal, 'total_salidas', ts, 'neto', te - ts);
end $$;

-- ---------------------------------------------------------------------
-- 17. PRESUPUESTO VS REAL (por grupo de gasto)
--     Presupuesto = gastos fijos del grupo (+ sueldos en Personal) + presupuesto adicional cargado
--     Real = gastos operativos pagados en el periodo
-- ---------------------------------------------------------------------
create or replace function public.presupuesto_vs_real(p_desde date, p_hasta date, p_sucursal uuid default null)
returns table (grupo_id uuid, grupo text, fijos numeric, adicional numeric, presupuesto numeric, gasto_real numeric, diferencia numeric, pct numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := public.fin_suc(p_sucursal);
begin
  if not (public.puede('finanzas') or public.puede('rentabilidad')) then raise exception 'No tienes acceso al presupuesto'; end if;
  return query
  with meses as (select m::date as mes, least((m + interval '1 month - 1 day')::date, p_hasta) as fin, greatest(m::date, p_desde) as ini,
                        ((least((m + interval '1 month - 1 day')::date, p_hasta) - greatest(m::date, p_desde) + 1)::numeric
                          / extract(day from (m + interval '1 month - 1 day'))::numeric) as frac
                   from generate_series(date_trunc('month', p_desde), date_trunc('month', p_hasta), interval '1 month') m),
  fij0 as (select gc.grupo_id, sum(public.monto_gasto_mes(g.id, ms.mes) * ms.frac
                   * case when suc is null or g.sucursal_id = suc then 1 when g.sucursal_id is null then public.reparto_sucursal(suc, ms.ini, ms.fin) else 0 end) as m
            from public.gastos_fijos g join public.gasto_conceptos gc on gc.id = g.concepto_id cross join meses ms
           where g.vigente_desde <= ms.fin and (g.vigente_hasta is null or g.vigente_hasta >= ms.ini)
           group by gc.grupo_id
          union all   -- si los sueldos no están cargados como gasto fijo, el sueldo del personal activo es el presupuesto de Personal
          select (select id from public.gasto_grupos where nombre = 'Personal'),
                 sum(pe.sueldo * ms.frac * case when suc is null or pe.sucursal_id = suc then 1 when pe.sucursal_id is null then public.reparto_sucursal(suc, ms.ini, ms.fin) else 0 end)
            from public.personal pe cross join meses ms
           where pe.activo and coalesce(pe.fecha_ingreso, ms.ini) <= ms.fin
             and not exists (select 1 from public.gastos_fijos g2 join public.gasto_conceptos c2 on c2.id = g2.concepto_id
                               join public.gasto_grupos gg2 on gg2.id = c2.grupo_id
                              where gg2.nombre = 'Personal' and g2.vigente_desde <= ms.fin and (g2.vigente_hasta is null or g2.vigente_hasta >= ms.ini))),
  fij as (select grupo_id, sum(m) as m from fij0 group by grupo_id),
  adi as (select p.grupo_id, sum(p.monto * ms.frac
                   * case when suc is null or p.sucursal_id = suc then 1 when p.sucursal_id is null then public.reparto_sucursal(suc, ms.ini, ms.fin) else 0 end) as m
            from public.presupuestos p join meses ms on ms.mes = p.mes group by p.grupo_id),
  rea as (select grupo_id, sum(monto * case when suc is null or sucursal_id = suc then 1 when sucursal_id is null then public.reparto_sucursal(suc, p_desde, p_hasta) else 0 end) as m
            from public.egresos_periodo(p_desde, p_hasta) where clase = 'operativo' group by grupo_id)
  select gg.id, gg.nombre, round(coalesce(f.m,0),2), round(coalesce(a.m,0),2), round(coalesce(f.m,0) + coalesce(a.m,0),2), round(coalesce(r.m,0),2),
         round(coalesce(r.m,0) - coalesce(f.m,0) - coalesce(a.m,0),2),
         case when coalesce(f.m,0) + coalesce(a.m,0) > 0 then round(100 * (coalesce(r.m,0) - coalesce(f.m,0) - coalesce(a.m,0)) / (coalesce(f.m,0) + coalesce(a.m,0)), 1) end
    from public.gasto_grupos gg left join fij f on f.grupo_id = gg.id left join adi a on a.grupo_id = gg.id left join rea r on r.grupo_id = gg.id
   where gg.nombre <> 'Devoluciones' and (coalesce(f.m,0) + coalesce(a.m,0) + coalesce(r.m,0) <> 0 or gg.activo)
   order by gg.orden, gg.nombre;
end $$;

-- ---------------------------------------------------------------------
-- 18. IMPUESTOS DEL PERIODO (guía para el contador)
-- ---------------------------------------------------------------------
create or replace function public.impuestos_periodo(p_desde date, p_hasta date, p_sucursal uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare suc uuid := public.fin_suc(p_sucursal); cfg public.configuracion;
  vf numeric; df numeric; cf numeric; cdev numeric; nf int; nc int;
begin
  if not (public.puede('finanzas') or public.puede('rentabilidad')) then raise exception 'No tienes acceso a impuestos'; end if;
  select * into cfg from public.configuracion where id = 1;
  select coalesce(sum(o.precio - public.dev_importe(o.id)), 0), count(*) into vf, nf
    from public.ordenes o where o.con_factura and not o.anulado and o.estado not in ('recibido','en_trabajo')
     and coalesce(o.fecha_terminado, o.fecha_recibido)::date between p_desde and p_hasta and (suc is null or o.sucursal_id = suc);
  select coalesce(sum(c.credito_fiscal), 0), count(*) into cf, nc
    from public.compras c where c.con_factura and c.estado = 'aprobada' and c.fecha_factura between p_desde and p_hasta and (suc is null or c.sucursal_id = suc);
  -- devoluciones a proveedores de compras con factura rebajan el crédito fiscal
  select coalesce(round(sum(i.importe) * cfg.iva_pct / 100, 2), 0) into cdev
    from public.devolucion_items i join public.devoluciones d on d.id = i.devolucion_id join public.compras c on c.id = d.compra_id
   where d.tipo = 'proveedor' and not d.anulado and c.con_factura and d.fecha between p_desde and p_hasta and (suc is null or d.sucursal_id = suc);
  df := round(vf * cfg.iva_pct / 100, 2);
  return jsonb_build_object('iva_pct', cfg.iva_pct, 'it_pct', cfg.it_pct,
    'ventas_facturadas', vf, 'facturas_emitidas', nf, 'base_ventas', vf - df - round(vf * cfg.it_pct / 100, 2),
    'debito_fiscal', df, 'it', round(vf * cfg.it_pct / 100, 2),
    'compras_facturadas', nc, 'credito_fiscal', cf - cdev, 'ajuste_devoluciones', cdev,
    'iva_a_pagar', greatest(df - (cf - cdev), 0), 'saldo_a_favor', greatest((cf - cdev) - df, 0),
    'total_estimado', greatest(df - (cf - cdev), 0) + round(vf * cfg.it_pct / 100, 2));
end $$;

-- ---------------------------------------------------------------------
-- 19. RESUMEN PARA LA PANTALLA DE FINANZAS
-- ---------------------------------------------------------------------
create or replace function public.resumen_finanzas(p_sucursal uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare suc uuid := public.fin_suc(p_sucursal);
begin
  if not public.puede('finanzas') then raise exception 'No tienes acceso a finanzas'; end if;
  return jsonb_build_object(
    'por_cobrar', (select coalesce(sum(saldo),0) from public.cxc_lista(suc)),
    'por_cobrar_vencido', (select coalesce(sum(saldo),0) from public.cxc_lista(suc) where dias > 0),
    'por_pagar', (select coalesce(sum(saldo),0) from public.cxp_lista(suc)),
    'por_pagar_vencido', (select coalesce(sum(saldo),0) from public.cxp_lista(suc) where dias > 0),
    'por_pagar_7dias', (select coalesce(sum(saldo),0) from public.cxp_lista(suc) where dias between -7 and 0),
    've_todas', public.ve_todas());
end $$;

-- ---------------------------------------------------------------------
-- 20. SEGURIDAD (RLS) Y AUDITORÍA
-- ---------------------------------------------------------------------
alter table public.devoluciones         enable row level security;
alter table public.devolucion_items     enable row level security;
alter table public.presupuestos         enable row level security;
alter table public.gastos_fijos_reales  enable row level security;
alter table public.costos_historial     enable row level security;

drop policy if exists dev_leer on public.devoluciones;
create policy dev_leer on public.devoluciones for select to authenticated
  using ((public.puede('finanzas') or public.puede('caja') or public.puede('compras')) and (public.ve_todas() or sucursal_id = public.mi_sucursal()));
drop policy if exists devi_leer on public.devolucion_items;
create policy devi_leer on public.devolucion_items for select to authenticated
  using (exists (select 1 from public.devoluciones d where d.id = devolucion_id));
drop policy if exists pres_leer on public.presupuestos;
create policy pres_leer on public.presupuestos for select to authenticated using (public.puede('finanzas') or public.puede('rentabilidad'));
drop policy if exists gfr_leer on public.gastos_fijos_reales;
create policy gfr_leer on public.gastos_fijos_reales for select to authenticated using (public.es_socio() or public.puede('finanzas'));
drop policy if exists ch_leer on public.costos_historial;
create policy ch_leer on public.costos_historial for select to authenticated using (public.es_socio() or public.puede('finanzas') or public.puede('compras'));
-- (sin políticas de escritura: todo pasa por las funciones de la app)

do $$
declare t text;
begin
  foreach t in array array['devoluciones','devolucion_items','presupuestos','gastos_fijos_reales'] loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

-- Comprobantes (fotos): Contabilidad también puede subir y ver
drop policy if exists comprobantes_leer_fin on storage.objects;
create policy comprobantes_leer_fin on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and public.puede('finanzas'));
drop policy if exists comprobantes_subir_fin on storage.objects;
create policy comprobantes_subir_fin on storage.objects for insert to authenticated
  with check (bucket_id = 'comprobantes' and public.puede('finanzas','editar'));

-- Funciones internas: no se llaman directamente desde la app
revoke execute on function public.lineas_venta(date, date) from public, anon, authenticated;

-- Fin del archivo 07
