-- =====================================================================
--  APP DE CONTROL GASBOL S.R.L. — FASE 2: TALLER Y CAJA
--  Requisito: haber ejecutado antes 01_instalacion_fase1.sql
--  Pegar COMPLETO, UNA sola vez, en Supabase → SQL Editor → Run.
--  (Se puede volver a ejecutar sin perder datos.)
--  Crea: órdenes de trabajo (con varios servicios), precios del programa
--  con fecha de vigencia, productos vendidos y repuestos con descuento de stock,
--  movimientos de inventario, cobros, caja chica, depósitos, cuentas bancarias
--  (QR por sucursal, programa, ahorro) con sus saldos, clasificación de gastos
--  (grupos y conceptos),
--  cierre diario con doble firma y las funciones del técnico.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. AYUDAS
-- ---------------------------------------------------------------------
-- Fecha de hoy en Bolivia
create or replace function public.hoy_bo() returns date
language sql stable as $$ select (now() at time zone 'America/La_Paz')::date $$;

-- ¿El usuario es técnico o ayudante? (no ven montos)
create or replace function public.es_taller() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('tecnico','ayudante'), false)
$$;

-- ---------------------------------------------------------------------
-- 1. ÓRDENES DE TRABAJO (y ventas de mostrador)
--    Estados: recibido → en_trabajo → terminado → cobrado (o enviado_programa) → entregado
-- ---------------------------------------------------------------------
create sequence if not exists public.ordenes_numero_seq;

create table if not exists public.ordenes (
  id                     uuid primary key default gen_random_uuid(),
  numero                 bigint not null unique default nextval('public.ordenes_numero_seq'),
  tipo                   text not null default 'taller' check (tipo in ('taller','venta')),
  sucursal_id            uuid not null references public.sucursales(id),
  vehiculo_id            uuid references public.vehiculos(id),
  cliente_id             uuid references public.clientes(id),
  cliente_nombre         text,                         -- venta a alguien no registrado
  servicio_id            uuid references public.servicios(id),      -- servicio principal (lo llena la app)
  servicios_texto        text,                                       -- "Mantenimiento + Regulado" (lo llena la app)
  cilindros_ids          uuid[] not null default '{}', -- cilindros que se recalifican
  tecnico_id             uuid references auth.users(id),
  ayudante_id            uuid references auth.users(id),
  precio                 numeric(12,2) not null default 0 check (precio >= 0),
  es_programa            boolean not null default false,
  monto_programa         numeric(12,2) not null default 0 check (monto_programa >= 0),
  pagado                 numeric(12,2) not null default 0,  -- lo calcula la app con los cobros
  costo_repuestos        numeric(12,2) not null default 0,  -- lo calcula la app con los repuestos
  estado                 text not null default 'recibido'
                         check (estado in ('recibido','en_trabajo','terminado','enviado_programa','cobrado','entregado')),
  observaciones          text,     -- de la recepción
  obs_tecnico            text,     -- del técnico
  fecha_recibido         timestamptz not null default now(),
  fecha_en_trabajo       timestamptz,
  fecha_terminado        timestamptz,
  fecha_enviado_programa timestamptz,
  fecha_cobrado          timestamptz,
  fecha_entregado        timestamptz,
  anulado                boolean not null default false,
  motivo_anulacion       text,
  creado_por             uuid default auth.uid() references auth.users(id),
  creado                 timestamptz not null default now()
);
-- Si ya estaba instalada la versión anterior de la Fase 2
alter table public.ordenes alter column servicio_id drop not null;
alter table public.ordenes add column if not exists servicios_texto text;

create index if not exists idx_ordenes_sucursal_estado on public.ordenes(sucursal_id, estado);
create index if not exists idx_ordenes_vehiculo on public.ordenes(vehiculo_id);
create index if not exists idx_ordenes_tecnico on public.ordenes(tecnico_id);

-- Saldo que debe pagar el cliente (precio menos lo que paga el programa, menos lo cobrado)
-- Venta a crédito (la usa el módulo de finanzas): se puede entregar con saldo
alter table public.ordenes add column if not exists credito boolean not null default false;
alter table public.ordenes add column if not exists credito_vence date;
alter table public.ordenes add column if not exists credito_por uuid references auth.users(id);
-- Gancho: crédito por devoluciones (lo completa el módulo de finanzas)
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'credito_devoluciones' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.credito_devoluciones(p_orden uuid) returns numeric language sql stable as 'select 0::numeric'$f$;
  end if;
end $$;

create or replace function public.saldo_cliente(o public.ordenes) returns numeric
language sql stable set search_path = public as $$
  select greatest(o.precio - (case when o.es_programa then o.monto_programa else 0 end) - o.pagado - public.credito_devoluciones(o.id), 0)
$$;

create or replace function public.trg_ordenes_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_veh  public.vehiculos;
  a_cobrar numeric;
  interno boolean := coalesce(current_setting('gasbol.total_interno', true),'0') = '1';
  pago_prog boolean := coalesce(current_setting('gasbol.programa_pago', true),'0') = '1';
begin
  if tg_op = 'INSERT' then
    if new.sucursal_id is null then new.sucursal_id := public.mi_sucursal(); end if;
    if new.sucursal_id is null then raise exception 'Elige la sucursal de la orden'; end if;
    new.estado := case when new.tipo = 'venta' then 'terminado' else 'recibido' end;
    new.fecha_recibido := now();
    if new.tipo = 'venta' then new.fecha_terminado := now(); end if;
    -- el precio se arma con los servicios y productos de la orden
    new.precio := 0; new.monto_programa := 0; new.servicio_id := null; new.servicios_texto := null;
    new.pagado := 0; new.costo_repuestos := 0; new.anulado := false;
  end if;

  -- Vehículo y cliente
  if new.tipo = 'taller' then
    if new.vehiculo_id is null then raise exception 'La orden de taller necesita la placa del vehículo'; end if;
    select * into v_veh from public.vehiculos where id = new.vehiculo_id;
    if tg_op = 'INSERT' and v_veh.anulado then raise exception 'El vehículo % está anulado', v_veh.placa; end if;
    new.cliente_id := v_veh.cliente_id;
  elsif new.cliente_id is null and coalesce(btrim(new.cliente_nombre),'') = '' then
    new.cliente_nombre := 'Cliente de mostrador';
  end if;

  -- Cilindros elegidos: deben ser del vehículo y estar activos
  if coalesce(array_length(new.cilindros_ids,1),0) > 0 and (tg_op = 'INSERT' or new.cilindros_ids <> old.cilindros_ids) then
    if exists (select 1 from unnest(new.cilindros_ids) c(id)
               where not exists (select 1 from public.cilindros x where x.id = c.id and x.vehiculo_id = new.vehiculo_id and x.activo)) then
      raise exception 'Hay un cilindro que no pertenece a este vehículo o está retirado';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    -- Anulación: solo socio, con motivo, sin cobros vigentes
    if new.anulado <> old.anulado then
      if auth.uid() is not null and not public.es_socio() then raise exception 'Solo un socio puede anular una orden'; end if;
      if not new.anulado then raise exception 'Una orden anulada no se puede reactivar; crea una nueva'; end if;
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
      if old.pagado > 0 then raise exception 'Primero anula los cobros de la orden'; end if;
      if old.estado = 'entregado' then raise exception 'No se puede anular una orden ya entregada'; end if;
      return new;
    end if;
    if old.anulado then
      if (to_jsonb(new) - 'costo_repuestos' - 'pagado' - 'precio' - 'monto_programa' - 'servicio_id' - 'servicios_texto')
         <> (to_jsonb(old) - 'costo_repuestos' - 'pagado' - 'precio' - 'monto_programa' - 'servicio_id' - 'servicios_texto') then
        raise exception 'La orden está anulada';
      end if;
      return new;
    end if;
    -- El precio solo lo cambia la app al sumar servicios y productos
    if not interno and (new.precio <> old.precio or new.monto_programa <> old.monto_programa
        or new.servicio_id is distinct from old.servicio_id or new.servicios_texto is distinct from old.servicios_texto) then
      raise exception 'El precio se calcula solo con los servicios y productos de la orden';
    end if;
    if new.es_programa <> old.es_programa then
      if old.pagado > 0 then raise exception 'La orden ya tiene cobros: no se puede cambiar entre particular y programa'; end if;
      if old.estado = 'entregado' then raise exception 'La orden ya fue entregada'; end if;
    end if;
    if new.vehiculo_id is distinct from old.vehiculo_id or new.tipo <> old.tipo or new.sucursal_id <> old.sucursal_id then
      raise exception 'No se puede cambiar el vehículo, el tipo ni la sucursal de una orden; anúlala y crea otra';
    end if;
    if old.estado = 'entregado' and new.cilindros_ids <> old.cilindros_ids then
      raise exception 'La orden ya fue entregada';
    end if;

    -- Cambios de estado permitidos
    if new.estado <> old.estado then
      if not (
           (old.estado = 'recibido'   and new.estado in ('en_trabajo','terminado'))
        or (old.estado = 'en_trabajo' and new.estado in ('recibido','terminado'))
        or (old.estado = 'terminado'  and new.estado in ('en_trabajo','enviado_programa','cobrado'))
        or (old.estado = 'terminado'  and new.estado = 'entregado' and new.credito)   -- venta a crédito autorizada
        or (old.estado = 'enviado_programa' and new.estado in ('terminado','entregado'))
        or (old.estado = 'enviado_programa' and new.estado = 'cobrado' and pago_prog)
        or (old.estado = 'cobrado'    and new.estado in ('entregado','terminado'))
        or (old.estado = 'cobrado'    and new.estado = 'enviado_programa' and pago_prog)
      ) then
        raise exception 'No se puede pasar de "%" a "%"', old.estado, new.estado;
      end if;
      if new.estado = 'enviado_programa' and not new.es_programa then
        raise exception 'Solo las órdenes del programa se envían al programa';
      end if;
      if new.estado = 'cobrado' and new.es_programa and not pago_prog then
        raise exception 'Una orden del programa pasa a "cobrada" solo cuando se registra el pago del programa (Programa del gobierno)';
      end if;
      if new.estado = 'cobrado' and public.saldo_cliente(new) > 0 then
        raise exception 'La orden todavía tiene saldo por cobrar';
      end if;
      if new.estado = 'entregado' and public.saldo_cliente(new) > 0 and not new.credito then
        raise exception 'No se puede entregar: el cliente todavía debe Bs %', public.saldo_cliente(new);
      end if;
      if old.tipo = 'venta' and new.estado in ('recibido','en_trabajo') then
        raise exception 'Una venta de mostrador no pasa por el taller';
      end if;
      if new.estado = 'terminado' and old.tipo = 'taller' and not exists (
           select 1 from public.orden_servicios where orden_id = new.id and not anulado) then
        raise exception 'La orden no tiene ningún servicio';
      end if;
      case new.estado
        when 'en_trabajo'       then new.fecha_en_trabajo := coalesce(new.fecha_en_trabajo, now());
        when 'terminado'        then new.fecha_terminado := now();
        when 'enviado_programa' then new.fecha_enviado_programa := now();
        when 'cobrado'          then new.fecha_cobrado := now();
        when 'entregado'        then new.fecha_entregado := now();
        else null;
      end case;
    end if;

    if not new.es_programa then new.monto_programa := 0; end if;
    a_cobrar := new.precio - new.monto_programa;
    if new.pagado > a_cobrar then
      raise exception 'El precio no puede quedar por debajo de lo ya cobrado al cliente (Bs %)', new.pagado;
    end if;

    -- Si estaba cobrada y ahora debe algo, vuelve a "terminado"; si terminó y no debe nada, pasa a "cobrado"
    if new.estado = 'cobrado' and public.saldo_cliente(new) > 0 then
      new.estado := 'terminado';
    elsif new.estado = 'terminado' and not new.es_programa and public.saldo_cliente(new) = 0 and new.precio > 0 then
      new.estado := 'cobrado';
      new.fecha_cobrado := now();
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_validar on public.ordenes;
create trigger trg_ordenes_validar before insert or update on public.ordenes
  for each row execute function public.trg_ordenes_validar();

-- Al terminar: actualiza las fechas del vehículo / de los cilindros (regla 4)
create or replace function public.trg_ordenes_al_terminar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_fecha date;
begin
  if new.tipo <> 'taller' or new.anulado then return new; end if;
  if new.fecha_terminado is null or (tg_op = 'UPDATE' and new.fecha_terminado is not distinct from old.fecha_terminado) then
    return new;
  end if;
  v_fecha := (new.fecha_terminado at time zone 'America/La_Paz')::date;
  if exists (select 1 from public.orden_servicios os join public.servicios s on s.id = os.servicio_id
             where os.orden_id = new.id and not os.anulado and s.actualiza = 'mantenimiento') then
    update public.vehiculos set ult_mantenimiento = v_fecha where id = new.vehiculo_id;
  end if;
  if exists (select 1 from public.orden_servicios os join public.servicios s on s.id = os.servicio_id
             where os.orden_id = new.id and not os.anulado and s.actualiza = 'conversion') then
    update public.vehiculos set fecha_conversion = v_fecha where id = new.vehiculo_id;
  end if;
  if exists (select 1 from public.orden_servicios os join public.servicios s on s.id = os.servicio_id
             where os.orden_id = new.id and not os.anulado and s.actualiza = 'recalificacion') then
    update public.cilindros set ult_recalificacion = v_fecha where id = any(new.cilindros_ids);
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_al_terminar on public.ordenes;
create trigger trg_ordenes_al_terminar after insert or update on public.ordenes
  for each row execute function public.trg_ordenes_al_terminar();

-- ---------------------------------------------------------------------
-- 2. MOVIMIENTOS DE INVENTARIO Y REPUESTOS DE CADA ORDEN
--    El stock solo baja por orden (regla 2). Anular un repuesto lo devuelve.
-- ---------------------------------------------------------------------
create table if not exists public.movimientos_inventario (
  id           bigserial primary key,
  producto_id  uuid not null references public.productos(id),
  sucursal_id  uuid not null references public.sucursales(id),
  tipo         text not null check (tipo in ('compra','uso','venta','traspaso_salida','traspaso_entrada','ajuste','anulacion')),
  cantidad     numeric(12,2) not null,      -- + entra, − sale
  orden_id     uuid references public.ordenes(id),
  referencia   text,
  usuario      uuid default auth.uid(),
  fecha        timestamptz not null default now()
);
create index if not exists idx_mov_inv_producto on public.movimientos_inventario(producto_id, sucursal_id);

create table if not exists public.orden_repuestos (
  id               uuid primary key default gen_random_uuid(),
  orden_id         uuid not null references public.ordenes(id),
  producto_id      uuid not null references public.productos(id),
  cantidad         numeric(12,2) not null check (cantidad > 0),
  costo_unitario   numeric(12,2) not null default 0,
  precio_unitario  numeric(12,2) not null,
  vendido          boolean not null default false,   -- true = se le vende al cliente (suma al precio)
  nro_serie        text,
  anulado          boolean not null default false,
  motivo_anulacion text,
  creado_por       uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now()
);
create index if not exists idx_orden_repuestos_orden on public.orden_repuestos(orden_id);
alter table public.orden_repuestos add column if not exists vendido boolean not null default false;
alter table public.orden_repuestos alter column precio_unitario drop default;

-- Mueve el stock de una sucursal y deja el movimiento registrado
create or replace function public.mover_stock(p_producto uuid, p_sucursal uuid, p_cantidad numeric,
                                              p_tipo text, p_orden uuid, p_ref text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.stock (producto_id, sucursal_id) values (p_producto, p_sucursal) on conflict do nothing;
  perform set_config('gasbol.mov_interno', '1', true);
  update public.stock set cantidad = cantidad + p_cantidad where producto_id = p_producto and sucursal_id = p_sucursal;
  perform set_config('gasbol.mov_interno', '0', true);
  insert into public.movimientos_inventario (producto_id, sucursal_id, tipo, cantidad, orden_id, referencia)
  values (p_producto, p_sucursal, p_tipo, p_cantidad, p_orden, p_ref);
end $$;

-- Ajustes manuales del socio en "Productos y stock" quedan como movimiento "ajuste"
create or replace function public.trg_stock_ajuste() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cantidad <> old.cantidad and coalesce(current_setting('gasbol.mov_interno', true),'0') <> '1' then
    insert into public.movimientos_inventario (producto_id, sucursal_id, tipo, cantidad, referencia)
    values (new.producto_id, new.sucursal_id, 'ajuste', new.cantidad - old.cantidad, 'Ajuste manual del socio');
  end if;
  return new;
end $$;
drop trigger if exists trg_stock_ajuste on public.stock;
create trigger trg_stock_ajuste after update on public.stock
  for each row execute function public.trg_stock_ajuste();

create or replace function public.recalcular_costo_orden(p_orden uuid) returns void
language sql security definer set search_path = public as $$
  update public.ordenes set costo_repuestos = coalesce((
    select sum(cantidad * costo_unitario) from public.orden_repuestos where orden_id = p_orden and not anulado), 0)
  where id = p_orden;
$$;

create or replace function public.trg_repuestos_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o public.ordenes;
  p public.productos;
begin
  select * into o from public.ordenes where id = new.orden_id;
  if tg_op = 'INSERT' then
    select * into p from public.productos where id = new.producto_id;
    if o.anulado then raise exception 'La orden está anulada'; end if;
    if o.estado = 'entregado' then raise exception 'La orden ya fue entregada'; end if;
    if not p.activo then raise exception 'El producto % no está activo', p.nombre; end if;
    if p.lleva_serie and coalesce(btrim(new.nro_serie),'') = '' then
      raise exception '% lleva número de serie: escríbelo', p.nombre;
    end if;
    new.costo_unitario := p.costo;
    if not new.vendido or new.precio_unitario is null then new.precio_unitario := p.precio; end if;
    if new.precio_unitario < 0 then raise exception 'El precio no puede ser negativo'; end if;
    if o.tipo = 'venta' then new.vendido := true; end if;
    new.anulado := false;
    new.nro_serie := nullif(btrim(new.nro_serie),'');
  else
    if new.producto_id <> old.producto_id or new.cantidad <> old.cantidad or new.orden_id <> old.orden_id or new.vendido <> old.vendido then
      raise exception 'Un repuesto cargado no se modifica: anúlalo y vuelve a cargarlo';
    end if;
    if new.precio_unitario <> old.precio_unitario then
      if not old.vendido then raise exception 'Solo se cambia el precio de los productos vendidos'; end if;
      if old.anulado then raise exception 'El producto está anulado'; end if;
      if o.estado = 'entregado' then raise exception 'La orden ya fue entregada'; end if;
      if new.precio_unitario < 0 then raise exception 'El precio no puede ser negativo'; end if;
    end if;
    if old.anulado and not new.anulado then raise exception 'Un repuesto anulado no se reactiva'; end if;
    if new.anulado and not old.anulado then
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular un repuesto hay que escribir el motivo'; end if;
      if o.estado = 'entregado' and auth.uid() is not null and not public.es_socio() then
        raise exception 'La orden ya fue entregada: solo un socio puede anular sus repuestos';
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_repuestos_validar on public.orden_repuestos;
create trigger trg_repuestos_validar before insert or update on public.orden_repuestos
  for each row execute function public.trg_repuestos_validar();

create or replace function public.trg_repuestos_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o public.ordenes;
begin
  select * into o from public.ordenes where id = new.orden_id;
  if tg_op = 'INSERT' then
    perform public.mover_stock(new.producto_id, o.sucursal_id, -new.cantidad,
      case when new.vendido then 'venta' else 'uso' end, o.id, 'Orden N° ' || o.numero);
  elsif new.anulado and not old.anulado then
    perform public.mover_stock(new.producto_id, o.sucursal_id, new.cantidad, 'anulacion', o.id,
      'Anulado en orden N° ' || o.numero || ': ' || new.motivo_anulacion);
  end if;
  perform public.recalcular_costo_orden(o.id);
  if new.vendido then perform public.recalcular_total_orden(o.id); end if;
  return new;
end $$;
drop trigger if exists trg_repuestos_stock on public.orden_repuestos;
create trigger trg_repuestos_stock after insert or update on public.orden_repuestos
  for each row execute function public.trg_repuestos_stock();

-- Al anular una orden, se devuelven sus repuestos al stock
create or replace function public.trg_ordenes_anular_repuestos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.anulado and not old.anulado then
    update public.orden_repuestos set anulado = true, motivo_anulacion = 'Orden anulada: ' || new.motivo_anulacion
    where orden_id = new.id and not anulado;
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_anular_repuestos on public.ordenes;
create trigger trg_ordenes_anular_repuestos after update on public.ordenes
  for each row execute function public.trg_ordenes_anular_repuestos();


-- ---------------------------------------------------------------------
-- 2b. PRECIOS DEL PROGRAMA (con fecha de vigencia) Y SERVICIOS DE CADA ORDEN
-- ---------------------------------------------------------------------
-- Precios que fija el programa del gobierno. Cuando cambian, se carga una
-- fila nueva con su fecha "vigente desde"; las anteriores quedan de historial.
create table if not exists public.precios_programa (
  id             uuid primary key default gen_random_uuid(),
  servicio_id    uuid not null references public.servicios(id),
  precio_total   numeric(12,2) not null check (precio_total >= 0),
  paga_programa  numeric(12,2) not null check (paga_programa >= 0),
  vigente_desde  date not null,
  observaciones  text,
  creado_por     uuid default auth.uid() references auth.users(id),
  creado         timestamptz not null default now(),
  unique (servicio_id, vigente_desde),
  check (paga_programa <= precio_total)
);

create or replace function public.precio_programa_vigente(p_servicio uuid, p_fecha date)
returns public.precios_programa
language sql stable security definer set search_path = public as $$
  select * from public.precios_programa
  where servicio_id = p_servicio and vigente_desde <= p_fecha
  order by vigente_desde desc limit 1
$$;

create table if not exists public.orden_servicios (
  id               uuid primary key default gen_random_uuid(),
  orden_id         uuid not null references public.ordenes(id),
  servicio_id      uuid not null references public.servicios(id),
  precio           numeric(12,2) not null default 0 check (precio >= 0),
  monto_programa   numeric(12,2) not null default 0 check (monto_programa >= 0),
  anulado          boolean not null default false,
  motivo_anulacion text,
  creado_por       uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now()
);
create index if not exists idx_orden_servicios_orden on public.orden_servicios(orden_id);

-- Suma servicios + productos vendidos y lo guarda en la orden
create or replace function public.recalcular_total_orden(p_orden uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_serv numeric; v_prog numeric; v_prod numeric; v_princ uuid; v_texto text;
begin
  select coalesce(sum(os.precio),0), coalesce(sum(os.monto_programa),0)
    into v_serv, v_prog from public.orden_servicios os where os.orden_id = p_orden and not os.anulado;
  select coalesce(sum(r.cantidad * r.precio_unitario),0)
    into v_prod from public.orden_repuestos r where r.orden_id = p_orden and r.vendido and not r.anulado;
  select os.servicio_id into v_princ from public.orden_servicios os
    where os.orden_id = p_orden and not os.anulado order by os.creado limit 1;
  select string_agg(s.nombre, ' + ' order by os.creado) into v_texto
    from public.orden_servicios os join public.servicios s on s.id = os.servicio_id
    where os.orden_id = p_orden and not os.anulado;
  perform set_config('gasbol.total_interno', '1', true);
  update public.ordenes set precio = v_serv + v_prod, monto_programa = v_prog,
         servicio_id = v_princ, servicios_texto = v_texto
   where id = p_orden;
  perform set_config('gasbol.total_interno', '0', true);
end $$;

create or replace function public.trg_orden_servicios_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o public.ordenes; sv public.servicios; pp public.precios_programa;
  migracion boolean := coalesce(current_setting('gasbol.migracion', true),'0') = '1';
  reprecio  boolean := coalesce(current_setting('gasbol.reprecio', true),'0') = '1';
begin
  if migracion then return new; end if;
  select * into o from public.ordenes where id = new.orden_id;
  select * into sv from public.servicios where id = new.servicio_id;
  if tg_op = 'INSERT' then
    if o.anulado then raise exception 'La orden está anulada'; end if;
    if o.estado = 'entregado' then raise exception 'La orden ya fue entregada'; end if;
    if not sv.activo then raise exception 'El servicio "%" no está activo', sv.nombre; end if;
    new.anulado := false;
  else
    if new.servicio_id <> old.servicio_id or new.orden_id <> old.orden_id then
      raise exception 'Para cambiar de servicio, anula esta línea y agrega el servicio correcto';
    end if;
    if new.anulado <> old.anulado then
      if not new.anulado then raise exception 'Una línea anulada no se reactiva'; end if;
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
      if o.estado = 'entregado' then raise exception 'La orden ya fue entregada'; end if;
      return new;
    end if;
    if old.anulado then raise exception 'La línea está anulada'; end if;
    if o.estado = 'entregado' and (new.precio <> old.precio or new.monto_programa <> old.monto_programa) then
      raise exception 'La orden ya fue entregada: no se puede cambiar el precio';
    end if;
  end if;

  if o.es_programa then
    -- Precio fijado por el programa, vigente a la fecha de recepción de la orden
    if tg_op = 'INSERT' or reprecio then
      pp := public.precio_programa_vigente(new.servicio_id, (o.fecha_recibido at time zone 'America/La_Paz')::date);
      if pp.id is null then
        raise exception 'No hay precio del programa para "%". Un socio debe cargarlo en Configuración → Precios del programa', sv.nombre;
      end if;
      new.precio := pp.precio_total;
      new.monto_programa := pp.paga_programa;
    elsif new.precio <> old.precio or new.monto_programa <> old.monto_programa then
      raise exception 'Los precios del programa son fijos (Configuración → Precios del programa)';
    end if;
  else
    new.monto_programa := 0;
    if reprecio then new.precio := sv.precio_base; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_orden_servicios_validar on public.orden_servicios;
create trigger trg_orden_servicios_validar before insert or update on public.orden_servicios
  for each row execute function public.trg_orden_servicios_validar();

create or replace function public.trg_orden_servicios_total() returns trigger
language plpgsql security definer set search_path = public as $$
declare o public.ordenes;
begin
  perform public.recalcular_total_orden(new.orden_id);
  -- Si quedó un servicio de recalificación activo, la orden debe tener cilindros elegidos
  select * into o from public.ordenes where id = new.orden_id;
  if not o.anulado and coalesce(array_length(o.cilindros_ids,1),0) = 0 and exists (
       select 1 from public.orden_servicios os join public.servicios s on s.id = os.servicio_id
       where os.orden_id = o.id and not os.anulado and s.actualiza = 'recalificacion')
     and coalesce(current_setting('gasbol.migracion', true),'0') <> '1' then
    raise exception 'Elige qué cilindro(s) se recalifican';
  end if;
  return new;
end $$;
drop trigger if exists trg_orden_servicios_total on public.orden_servicios;
create trigger trg_orden_servicios_total after insert or update on public.orden_servicios
  for each row execute function public.trg_orden_servicios_total();

-- Al cambiar entre particular y programa (sin cobros), se vuelven a poner los precios
create or replace function public.trg_ordenes_reprecio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.es_programa <> old.es_programa and not new.anulado then
    perform set_config('gasbol.reprecio', '1', true);
    update public.orden_servicios set precio = precio where orden_id = new.id and not anulado;
    perform set_config('gasbol.reprecio', '0', true);
    perform public.recalcular_total_orden(new.id);
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_reprecio on public.ordenes;
create trigger trg_ordenes_reprecio after update on public.ordenes
  for each row execute function public.trg_ordenes_reprecio();

-- Crea la orden completa (orden + servicios + productos vendidos) en un solo paso
-- p = {tipo, sucursal_id, vehiculo_id, cliente_id, cliente_nombre, es_programa, tecnico_id, ayudante_id,
--      observaciones, cilindros_ids:[...], servicios:[{servicio_id, precio}], productos:[{producto_id, cantidad, precio_unitario, nro_serie}],
--      pago:{monto, forma, cuenta_id}}   ← pago a cuenta opcional (cuenta solo para depósito)
create or replace function public.crear_orden(p jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid; x jsonb; n_serv int; n_prod int; v_tipo text := coalesce(p->>'tipo','taller');
begin
  n_serv := coalesce(jsonb_array_length(p->'servicios'),0);
  n_prod := coalesce(jsonb_array_length(p->'productos'),0);
  if v_tipo = 'taller' and n_serv = 0 then raise exception 'Elige al menos un servicio'; end if;
  if v_tipo = 'venta' and n_serv + n_prod = 0 then raise exception 'Agrega al menos un producto'; end if;

  insert into public.ordenes (tipo, sucursal_id, vehiculo_id, cliente_id, cliente_nombre, es_programa,
                              tecnico_id, ayudante_id, observaciones, cilindros_ids)
  values (v_tipo, nullif(p->>'sucursal_id','')::uuid, nullif(p->>'vehiculo_id','')::uuid,
          nullif(p->>'cliente_id','')::uuid, nullif(btrim(p->>'cliente_nombre'),''),
          coalesce((p->>'es_programa')::boolean, false),
          nullif(p->>'tecnico_id','')::uuid, nullif(p->>'ayudante_id','')::uuid,
          nullif(btrim(p->>'observaciones'),''),
          coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(p->'cilindros_ids')), '{}'))
  returning id into v_id;

  for x in select * from jsonb_array_elements(coalesce(p->'servicios','[]')) loop
    insert into public.orden_servicios (orden_id, servicio_id, precio)
    values (v_id, (x->>'servicio_id')::uuid, coalesce(nullif(x->>'precio','')::numeric, 0));
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p->'productos','[]')) loop
    insert into public.orden_repuestos (orden_id, producto_id, cantidad, precio_unitario, nro_serie, vendido)
    values (v_id, (x->>'producto_id')::uuid, (x->>'cantidad')::numeric,
            nullif(x->>'precio_unitario','')::numeric, nullif(btrim(x->>'nro_serie'),''), true);
  end loop;

  -- Pago a cuenta al abrir la orden (opcional)
  if coalesce(nullif(p->'pago'->>'monto','')::numeric, 0) > 0 then
    insert into public.pagos (orden_id, monto, forma, cuenta_id)
    values (v_id, (p->'pago'->>'monto')::numeric, coalesce(nullif(p->'pago'->>'forma',''), 'efectivo'),
            nullif(p->'pago'->>'cuenta_id','')::uuid);
  end if;
  return v_id;
end $$;

-- Órdenes que ya existían sin líneas de servicio (versión anterior): se les crea la línea
do $$
begin
  perform set_config('gasbol.migracion', '1', true);
  insert into public.orden_servicios (orden_id, servicio_id, precio, monto_programa, anulado)
  select o.id, o.servicio_id, o.precio, o.monto_programa, false
  from public.ordenes o
  where o.servicio_id is not null
    and not exists (select 1 from public.orden_servicios os where os.orden_id = o.id);
  update public.ordenes o set servicios_texto = s.nombre
  from public.servicios s where s.id = o.servicio_id and o.servicios_texto is null;
  perform set_config('gasbol.migracion', '0', true);
end $$;


-- ---------------------------------------------------------------------
-- 2c. CUENTAS BANCARIAS
--     · Una cuenta QR por sucursal (los cobros por QR van a la cuenta de su sucursal)
--     · Cuenta del programa (donde paga el gobierno)
--     · Cuenta de ahorro (utilidades del año)
-- ---------------------------------------------------------------------
create table if not exists public.cuentas (
  id              uuid primary key default gen_random_uuid(),
  nombre          text not null unique,
  tipo            text not null check (tipo in ('qr_sucursal','programa','ahorro','otra')),
  banco           text,
  numero          text,
  sucursal_id     uuid references public.sucursales(id),   -- solo para las cuentas QR de sucursal
  saldo_inicial   numeric(12,2) not null default 0,
  fecha_inicio    date not null default public.hoy_bo(),   -- desde qué día la app lleva el saldo
  activa          boolean not null default true,
  creado          timestamptz not null default now(),
  check (tipo <> 'qr_sucursal' or sucursal_id is not null)
);
-- Una sola cuenta QR activa por sucursal
create unique index if not exists uq_cuenta_qr_sucursal on public.cuentas(sucursal_id) where tipo = 'qr_sucursal' and activa;

insert into public.cuentas (nombre, tipo, sucursal_id)
select 'QR ' || s.nombre, 'qr_sucursal', s.id from public.sucursales s
where not exists (select 1 from public.cuentas c where c.sucursal_id = s.id and c.tipo = 'qr_sucursal')
on conflict (nombre) do nothing;
insert into public.cuentas (nombre, tipo) values
  ('Cuenta del programa', 'programa'),
  ('Cuenta de ahorro (utilidades)', 'ahorro')
on conflict (nombre) do nothing;

create or replace function public.cuenta_qr_sucursal(p_sucursal uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.cuentas where sucursal_id = p_sucursal and tipo = 'qr_sucursal' and activa limit 1
$$;

-- Movimientos que el socio registra a mano entre cuentas: transferencias, retiros, ingresos, ajustes
create table if not exists public.banco_movimientos (
  id               uuid primary key default gen_random_uuid(),
  fecha            date not null default public.hoy_bo(),
  tipo             text not null check (tipo in ('transferencia','retiro','ingreso','ajuste')),
  cuenta_origen    uuid references public.cuentas(id),
  cuenta_destino   uuid references public.cuentas(id),
  monto            numeric(12,2) not null check (monto > 0),
  concepto         text not null,
  comprobante      text,
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text,
  check (cuenta_origen is distinct from cuenta_destino)
);

create or replace function public.trg_banco_mov_validar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.anulado := false;
    if coalesce(btrim(new.concepto),'') = '' then raise exception 'Escribe el concepto'; end if;
    if new.tipo = 'transferencia' and (new.cuenta_origen is null or new.cuenta_destino is null) then
      raise exception 'Una transferencia necesita la cuenta de origen y la de destino';
    elsif new.tipo = 'retiro' and new.cuenta_origen is null then raise exception 'Elige la cuenta de la que sale el dinero';
    elsif new.tipo = 'ingreso' and new.cuenta_destino is null then raise exception 'Elige la cuenta a la que entra el dinero';
    elsif new.tipo = 'ajuste' and num_nonnulls(new.cuenta_origen, new.cuenta_destino) <> 1 then
      raise exception 'Un ajuste lleva una sola cuenta (origen si resta, destino si suma)';
    end if;
    if new.tipo = 'retiro' then new.cuenta_destino := null; end if;
    if new.tipo = 'ingreso' then new.cuenta_origen := null; end if;
  else
    if new.monto <> old.monto or new.cuenta_origen is distinct from old.cuenta_origen
       or new.cuenta_destino is distinct from old.cuenta_destino or new.fecha <> old.fecha then
      raise exception 'Un movimiento no se modifica: anúlalo y regístralo de nuevo';
    end if;
    if new.anulado <> old.anulado then
      if not new.anulado then raise exception 'Un movimiento anulado no se reactiva'; end if;
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_banco_mov_validar on public.banco_movimientos;
create trigger trg_banco_mov_validar before insert or update on public.banco_movimientos
  for each row execute function public.trg_banco_mov_validar();

-- ---------------------------------------------------------------------
-- 3. CIERRES DE CAJA (se crean antes porque cobros y caja los consultan)
-- ---------------------------------------------------------------------
create table if not exists public.cierres_caja (
  id                 uuid primary key default gen_random_uuid(),
  sucursal_id        uuid not null references public.sucursales(id),
  fecha              date not null,
  saldo_inicial      numeric(12,2) not null default 0,
  efectivo_cobrado   numeric(12,2) not null default 0,
  qr_cobrado         numeric(12,2) not null default 0,
  deposito_cobrado   numeric(12,2) not null default 0,
  depositos_banco    numeric(12,2) not null default 0,
  esperado           numeric(12,2) not null default 0,
  contado            numeric(12,2) not null default 0,
  diferencia         numeric(12,2) not null default 0,
  explicacion        text,
  estado             text not null default 'pendiente_socio' check (estado in ('pendiente_socio','cerrado','devuelto')),
  secretaria_id      uuid references auth.users(id),
  firma_secretaria   timestamptz,
  socio_id           uuid references auth.users(id),
  firma_socio        timestamptz,
  comentario_socio   text,
  cuenta_qr_id       uuid references public.cuentas(id),
  qr_saldo_inicial   numeric(12,2) not null default 0,
  qr_entradas        numeric(12,2) not null default 0,
  qr_salidas         numeric(12,2) not null default 0,
  qr_esperado        numeric(12,2) not null default 0,
  qr_banco           numeric(12,2),            -- saldo que muestra la app del banco (opcional)
  qr_diferencia      numeric(12,2),
  unique (sucursal_id, fecha)
);
alter table public.cierres_caja add column if not exists cuenta_qr_id uuid references public.cuentas(id);
alter table public.cierres_caja add column if not exists qr_saldo_inicial numeric(12,2) not null default 0;
alter table public.cierres_caja add column if not exists qr_entradas numeric(12,2) not null default 0;
alter table public.cierres_caja add column if not exists qr_salidas numeric(12,2) not null default 0;
alter table public.cierres_caja add column if not exists qr_esperado numeric(12,2) not null default 0;
alter table public.cierres_caja add column if not exists qr_banco numeric(12,2);
alter table public.cierres_caja add column if not exists qr_diferencia numeric(12,2);
alter table public.cierres_caja add column if not exists pagos_efectivo numeric(12,2) not null default 0;
alter table public.cierres_caja add column if not exists repos_efectivo numeric(12,2) not null default 0;
alter table public.cierres_caja add column if not exists qr_pagos numeric(12,2) not null default 0;
alter table public.cierres_caja add column if not exists cc_saldo_final numeric(12,2) not null default 0;

-- ¿El día ya tiene cierre firmado (o esperando la firma del socio)?
create or replace function public.dia_cerrado(p_sucursal uuid, p_fecha date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cierres_caja
                 where sucursal_id = p_sucursal and fecha = p_fecha and estado in ('pendiente_socio','cerrado'))
$$;

-- ---------------------------------------------------------------------
-- 4. COBROS (cada boliviano ligado a una orden — regla 1)
-- ---------------------------------------------------------------------
create table if not exists public.pagos (
  id               uuid primary key default gen_random_uuid(),
  orden_id         uuid not null references public.ordenes(id),
  sucursal_id      uuid not null references public.sucursales(id),
  monto            numeric(12,2) not null check (monto > 0),
  forma            text not null check (forma in ('efectivo','qr','deposito')),
  cuenta_id        uuid references public.cuentas(id),   -- a qué cuenta entró (QR o depósito)
  tipo             text not null default 'adelanto' check (tipo in ('adelanto','saldo','total')),
  fecha            date not null default public.hoy_bo(),
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text
);
create index if not exists idx_pagos_orden on public.pagos(orden_id);
alter table public.pagos add column if not exists cuenta_id uuid references public.cuentas(id);
create index if not exists idx_pagos_sucursal_fecha on public.pagos(sucursal_id, fecha);

create or replace function public.trg_pagos_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o public.ordenes;
  saldo numeric;
begin
  select * into o from public.ordenes where id = new.orden_id;
  if tg_op = 'INSERT' then
    if o.anulado then raise exception 'La orden está anulada'; end if;
    new.sucursal_id := o.sucursal_id;
    new.fecha := public.hoy_bo();
    new.anulado := false;
    -- Cuenta: QR → la cuenta QR de la sucursal; depósito → la elegida (o la QR de la sucursal)
    if new.forma = 'efectivo' then
      new.cuenta_id := null;
    elsif new.forma = 'qr' or new.cuenta_id is null then
      new.cuenta_id := public.cuenta_qr_sucursal(new.sucursal_id);
      if new.cuenta_id is null then
        raise exception 'La sucursal no tiene cuenta QR configurada (Configuración → Cuentas bancarias)';
      end if;
    elsif not exists (select 1 from public.cuentas where id = new.cuenta_id and activa) then
      raise exception 'La cuenta elegida no está activa';
    end if;
    if public.dia_cerrado(new.sucursal_id, new.fecha) then
      raise exception 'La caja de hoy ya se cerró en esta sucursal: el cobro no se puede registrar hoy';
    end if;
    saldo := public.saldo_cliente(o);
    if new.monto > saldo then
      raise exception 'El cobro (Bs %) es mayor al saldo de la orden (Bs %)', new.monto, saldo;
    end if;
    new.tipo := case when new.monto = saldo and o.pagado = 0 then 'total'
                     when new.monto = saldo then 'saldo'
                     else 'adelanto' end;
  else
    if new.monto <> old.monto or new.forma <> old.forma or new.orden_id <> old.orden_id or new.fecha <> old.fecha
       or (new.cuenta_id is distinct from old.cuenta_id and coalesce(current_setting('gasbol.migracion', true),'0') <> '1') then
      raise exception 'Un cobro no se modifica: un socio lo anula y se registra de nuevo';
    end if;
    if new.anulado <> old.anulado then
      if auth.uid() is not null and not public.es_socio() then raise exception 'Solo un socio puede anular un cobro'; end if;
      if not new.anulado then raise exception 'Un cobro anulado no se reactiva'; end if;
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
      if public.dia_cerrado(old.sucursal_id, old.fecha) then
        raise exception 'Ese día ya tiene cierre de caja firmado: el cobro no se puede anular';
      end if;
      if o.estado = 'entregado' then raise exception 'La orden ya fue entregada: el cobro no se puede anular'; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_pagos_validar on public.pagos;
create trigger trg_pagos_validar before insert or update on public.pagos
  for each row execute function public.trg_pagos_validar();

-- Actualiza lo pagado en la orden y la pasa a "cobrado" si ya no debe nada
create or replace function public.trg_pagos_a_orden() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  total numeric;
  o public.ordenes;
begin
  select coalesce(sum(monto),0) into total from public.pagos where orden_id = new.orden_id and not anulado;
  update public.ordenes set pagado = total where id = new.orden_id returning * into o;
  if o.estado = 'terminado' and not o.es_programa and public.saldo_cliente(o) = 0 then
    update public.ordenes set estado = 'cobrado' where id = o.id;
  elsif o.estado = 'cobrado' and public.saldo_cliente(o) > 0 then
    update public.ordenes set estado = 'terminado' where id = o.id;   -- se anuló un cobro
  end if;
  return new;
end $$;
drop trigger if exists trg_pagos_a_orden on public.pagos;
create trigger trg_pagos_a_orden after insert or update on public.pagos
  for each row execute function public.trg_pagos_a_orden();


-- ---------------------------------------------------------------------
-- 4b. CLASIFICACIÓN DE GASTOS: grupos y conceptos (producto o servicio)
--     La administra el socio en Configuración → Gastos. Cada gasto de caja
--     chica y cada pago en efectivo o QR elige su grupo y concepto.
-- ---------------------------------------------------------------------
create table if not exists public.gasto_grupos (
  id           uuid primary key default gen_random_uuid(),
  nombre       text not null unique,
  descripcion  text,
  orden        int not null default 0,
  activo       boolean not null default true,
  creado       timestamptz not null default now()
);

create table if not exists public.gasto_conceptos (
  id           uuid primary key default gen_random_uuid(),
  grupo_id     uuid not null references public.gasto_grupos(id),
  nombre       text not null,
  descripcion  text,
  tipo         text not null default 'servicio' check (tipo in ('producto','servicio')),
  orden        int not null default 0,
  activo       boolean not null default true,
  creado       timestamptz not null default now(),
  unique (grupo_id, nombre)
);

-- Clasificación inicial (se puede cambiar, desactivar o ampliar)
do $$
declare g uuid; r record;
begin
  for r in select * from (values
    (1,  'Servicios básicos',            'Luz, agua, internet y teléfono de las sucursales'),
    (2,  'Alquileres',                   'Alquiler de locales y equipos'),
    (3,  'Personal',                     'Pagos al personal fuera de la planilla mensual'),
    (4,  'Insumos y herramientas de taller', 'Lo que se consume o usa en el taller (no repuestos vendidos al cliente)'),
    (5,  'Mantenimiento del local',      'Arreglos y mejoras de las sucursales'),
    (6,  'Limpieza y oficina',           'Artículos de limpieza, escritorio y consumo diario'),
    (7,  'Transporte y envíos',          'Pasajes, combustible y encomiendas'),
    (8,  'Impuestos y trámites',         'Impuestos, patentes y trámites ante instituciones'),
    (9,  'Bancos',                       'Comisiones y cargos bancarios'),
    (10, 'Publicidad',                   'Promoción del negocio'),
    (11, 'Otros gastos',                 'Gastos que no entran en otro grupo')
  ) as t(orden, nombre, descripcion) loop
    insert into public.gasto_grupos (nombre, descripcion, orden) values (r.nombre, r.descripcion, r.orden)
    on conflict (nombre) do nothing;
  end loop;

  for r in select * from (values
    ('Servicios básicos', 'Energía eléctrica', 'servicio'), ('Servicios básicos', 'Agua potable', 'servicio'),
    ('Servicios básicos', 'Internet', 'servicio'), ('Servicios básicos', 'Teléfono y celular', 'servicio'),
    ('Alquileres', 'Alquiler del local', 'servicio'), ('Alquileres', 'Alquiler de equipos', 'servicio'),
    ('Personal', 'Adelanto de sueldo', 'servicio'), ('Personal', 'Refrigerio', 'producto'),
    ('Personal', 'Ropa de trabajo y seguridad', 'producto'), ('Personal', 'Pago a técnico externo', 'servicio'),
    ('Insumos y herramientas de taller', 'Herramientas', 'producto'), ('Insumos y herramientas de taller', 'Lubricantes y químicos', 'producto'),
    ('Insumos y herramientas de taller', 'Insumos de taller (trapos, lijas, cintas)', 'producto'), ('Insumos y herramientas de taller', 'Recarga de gas para pruebas', 'producto'),
    ('Mantenimiento del local', 'Reparaciones', 'servicio'), ('Mantenimiento del local', 'Materiales de construcción y pintura', 'producto'),
    ('Mantenimiento del local', 'Mantenimiento de equipos (compresor, elevador)', 'servicio'),
    ('Limpieza y oficina', 'Artículos de limpieza', 'producto'), ('Limpieza y oficina', 'Material de escritorio', 'producto'),
    ('Limpieza y oficina', 'Fotocopias e impresiones', 'servicio'), ('Limpieza y oficina', 'Agua para consumo', 'producto'),
    ('Transporte y envíos', 'Pasajes y movilidad', 'servicio'), ('Transporte y envíos', 'Combustible', 'producto'),
    ('Transporte y envíos', 'Encomiendas y envíos', 'servicio'),
    ('Impuestos y trámites', 'Impuestos nacionales (SIN)', 'servicio'), ('Impuestos y trámites', 'Patentes municipales', 'servicio'),
    ('Impuestos y trámites', 'Trámites y certificaciones', 'servicio'), ('Impuestos y trámites', 'Cuota de plan de pagos', 'servicio'),
    ('Bancos', 'Comisiones bancarias', 'servicio'),
    ('Publicidad', 'Publicidad en redes sociales', 'servicio'), ('Publicidad', 'Material impreso (banners, volantes)', 'producto'),
    ('Otros gastos', 'Otros', 'servicio')
  ) as t(grupo, nombre, tipo) loop
    select id into g from public.gasto_grupos where nombre = r.grupo;
    insert into public.gasto_conceptos (grupo_id, nombre, tipo) values (g, r.nombre, r.tipo)
    on conflict (grupo_id, nombre) do nothing;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 5. CAJA: CAJA CHICA, DEPÓSITOS AL BANCO Y PAGOS DEL DÍA
--    · gasto_caja_chica       gasto chico con foto (sale de la caja chica)
--    · reposicion_caja_chica  entra a la caja chica; sale del efectivo, de la cuenta QR o lo trae un socio
--    · deposito_banco         sale del efectivo y entra a una cuenta del banco
--    · pago_efectivo          pago hecho con el efectivo de la caja (proveedor, adelanto, etc.)
--    · pago_qr                pago hecho desde la cuenta QR de la sucursal
-- ---------------------------------------------------------------------
create table if not exists public.caja_movimientos (
  id               uuid primary key default gen_random_uuid(),
  sucursal_id      uuid not null references public.sucursales(id),
  tipo             text not null,
  origen           text check (origen in ('efectivo','qr','externo')),   -- de dónde sale la reposición de caja chica
  monto            numeric(12,2) not null check (monto > 0),
  concepto         text not null,                        -- detalle (si no se escribe, se usa el nombre del concepto)
  concepto_id      uuid references public.gasto_conceptos(id),   -- clasificación del gasto (grupo → concepto)
  cuenta_id        uuid references public.cuentas(id),   -- depósito: cuenta destino · pago QR / reposición desde QR: cuenta origen
  comprobante      text,          -- ruta de la foto en el espacio "comprobantes"
  fecha            date not null default public.hoy_bo(),
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text
);
create index if not exists idx_caja_mov_sucursal on public.caja_movimientos(sucursal_id, fecha);
alter table public.caja_movimientos add column if not exists cuenta_id uuid references public.cuentas(id);
alter table public.caja_movimientos add column if not exists concepto_id uuid references public.gasto_conceptos(id);
alter table public.caja_movimientos add column if not exists origen text check (origen in ('efectivo','qr','externo'));
alter table public.caja_movimientos drop constraint if exists caja_movimientos_tipo_check;
alter table public.caja_movimientos add constraint caja_movimientos_tipo_check
  check (tipo in ('gasto_caja_chica','reposicion_caja_chica','deposito_banco','pago_efectivo','pago_qr'));
-- Reposiciones anteriores sin origen: se toman como salidas del efectivo
do $$
begin
  perform set_config('gasbol.migracion', '1', true);
  update public.caja_movimientos set origen = 'efectivo' where tipo = 'reposicion_caja_chica' and origen is null;
  perform set_config('gasbol.migracion', '0', true);
end $$;

-- Efectivo que debería haber en la caja de una sucursal al final de un día:
-- lo contado en el cierre anterior + efectivo cobrado − depósitos − pagos en efectivo − reposiciones desde el efectivo
create or replace function public.efectivo_esperado(p_sucursal uuid, p_fecha date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select contado from public.cierres_caja
                    where sucursal_id = p_sucursal and fecha < p_fecha and estado in ('pendiente_socio','cerrado')
                    order by fecha desc limit 1), 0)
       + coalesce((select sum(monto) from public.pagos
                    where sucursal_id = p_sucursal and fecha = p_fecha and forma = 'efectivo' and not anulado), 0)
       - coalesce((select sum(monto) from public.caja_movimientos
                    where sucursal_id = p_sucursal and fecha = p_fecha and not anulado
                      and (tipo in ('deposito_banco','pago_efectivo') or (tipo = 'reposicion_caja_chica' and origen = 'efectivo'))), 0)
$$;

create or replace function public.saldo_caja_chica(p_sucursal uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when tipo = 'reposicion_caja_chica' then monto
                           when tipo = 'gasto_caja_chica' then -monto else 0 end), 0)
  from public.caja_movimientos where sucursal_id = p_sucursal and not anulado
$$;

create or replace function public.trg_caja_mov_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  saldo numeric; tope numeric; disp numeric;
  toca_efectivo boolean; toca_qr boolean;
begin
  if tg_op = 'INSERT' then
    if new.sucursal_id is null then new.sucursal_id := public.mi_sucursal(); end if;
    new.fecha := public.hoy_bo();
    new.anulado := false;
    -- Gastos y pagos: deben tener grupo y concepto de gasto
    if new.tipo in ('gasto_caja_chica','pago_efectivo','pago_qr') then
      if new.concepto_id is null then raise exception 'Elige el grupo y el concepto del gasto'; end if;
      if not exists (select 1 from public.gasto_conceptos c join public.gasto_grupos g on g.id = c.grupo_id
                     where c.id = new.concepto_id and c.activo and g.activo) then
        raise exception 'El concepto de gasto elegido no está activo';
      end if;
      if coalesce(btrim(new.concepto),'') = '' then
        select nombre into new.concepto from public.gasto_conceptos where id = new.concepto_id;
      end if;
    else
      new.concepto_id := null;
    end if;
    if coalesce(btrim(new.concepto),'') = '' then raise exception 'Escribe el concepto'; end if;
    if new.tipo = 'reposicion_caja_chica' then new.origen := coalesce(new.origen, 'efectivo'); else new.origen := null; end if;
    if new.tipo not in ('deposito_banco') then new.cuenta_id := null; end if;

    toca_efectivo := new.tipo in ('deposito_banco','pago_efectivo') or (new.tipo = 'reposicion_caja_chica' and new.origen = 'efectivo');
    toca_qr := new.tipo = 'pago_qr' or (new.tipo = 'reposicion_caja_chica' and new.origen = 'qr');
    if public.dia_cerrado(new.sucursal_id, new.fecha) then
      raise exception 'La caja de hoy ya se cerró en esta sucursal: este movimiento no se puede registrar hoy';
    end if;
    if new.tipo in ('gasto_caja_chica','pago_efectivo','pago_qr') and coalesce(new.comprobante,'') = '' then
      raise exception 'Este pago necesita la foto del comprobante';
    end if;

    -- No se puede sacar más efectivo del que hay en la caja
    if toca_efectivo then
      disp := public.efectivo_esperado(new.sucursal_id, new.fecha);
      if new.monto > disp then
        raise exception 'No hay suficiente efectivo en caja: hay Bs % y se quiere sacar Bs %', disp, new.monto;
      end if;
    end if;
    -- Pagos y reposiciones desde la cuenta QR de la sucursal
    if toca_qr then
      new.cuenta_id := public.cuenta_qr_sucursal(new.sucursal_id);
      if new.cuenta_id is null then raise exception 'La sucursal no tiene cuenta QR configurada'; end if;
      disp := public.saldo_cuenta(new.cuenta_id, new.fecha);
      if new.monto > disp then
        raise exception 'No hay suficiente saldo en la cuenta QR: hay Bs % y se quiere pagar Bs %', disp, new.monto;
      end if;
    end if;

    saldo := public.saldo_caja_chica(new.sucursal_id);
    select tope_caja_chica into tope from public.sucursales where id = new.sucursal_id;
    if new.tipo = 'gasto_caja_chica' then
      if new.monto > saldo then
        raise exception 'El gasto (Bs %) supera el saldo de caja chica (Bs %)', new.monto, saldo;
      end if;
    elsif new.tipo = 'reposicion_caja_chica' then
      if saldo + new.monto > tope then
        raise exception 'Con esta reposición la caja chica pasaría el tope (Bs %). Máximo a reponer: Bs %', tope, tope - saldo;
      end if;
    elsif new.tipo = 'deposito_banco' then
      if new.cuenta_id is null then new.cuenta_id := public.cuenta_qr_sucursal(new.sucursal_id); end if;
      if new.cuenta_id is null or not exists (select 1 from public.cuentas where id = new.cuenta_id and activa) then
        raise exception 'Elige la cuenta del banco donde se depositó';
      end if;
    end if;
  else
    if new.monto <> old.monto or new.tipo <> old.tipo or new.sucursal_id <> old.sucursal_id
       or (new.origen is distinct from old.origen and coalesce(current_setting('gasbol.migracion', true),'0') <> '1')
       or (new.concepto_id is distinct from old.concepto_id and coalesce(current_setting('gasbol.migracion', true),'0') <> '1')
       or (new.cuenta_id is distinct from old.cuenta_id and coalesce(current_setting('gasbol.migracion', true),'0') <> '1') then
      raise exception 'Un movimiento de caja no se modifica: un socio lo anula y se registra de nuevo';
    end if;
    if new.anulado <> old.anulado then
      if auth.uid() is not null and not public.es_socio() then raise exception 'Solo un socio puede anular'; end if;
      if not new.anulado then raise exception 'Un movimiento anulado no se reactiva'; end if;
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
      if public.dia_cerrado(old.sucursal_id, old.fecha) then
        raise exception 'Ese día ya tiene cierre firmado: el movimiento no se puede anular';
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_caja_mov_validar on public.caja_movimientos;
create trigger trg_caja_mov_validar before insert or update on public.caja_movimientos
  for each row execute function public.trg_caja_mov_validar();


-- ---------------------------------------------------------------------
-- 5b. SALDOS DE LAS CUENTAS BANCARIAS
--     Entra: cobros por QR o depósito, depósitos de efectivo, transferencias e ingresos.
--     Sale:  transferencias, retiros y ajustes.
-- ---------------------------------------------------------------------
-- Todos los movimientos de una cuenta (para ver el detalle y calcular saldos)
-- Gancho para movimientos de fases siguientes (pagos del programa, pagos a proveedores…).
-- Se crea vacío solo si no existe, para que volver a ejecutar este archivo no lo borre.
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'movimientos_cuenta_extra' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.movimientos_cuenta_extra(p_cuenta uuid, p_desde date, p_hasta date)
      returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
      language sql stable as 'select null::date, null::timestamptz, null::text, null::text, 0::numeric, 0::numeric, null::uuid, false where false'$f$;
  end if;
end $$;

create or replace function public.movimientos_cuenta(p_cuenta uuid, p_desde date, p_hasta date)
returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
language sql stable security definer set search_path = public as $$
  with c as (select * from public.cuentas where id = p_cuenta)
  select p.fecha, p.creado, case p.forma when 'qr' then 'Cobro QR' else 'Depósito de cliente' end,
         'Orden N° ' || o.numero || coalesce(' · ' || v.placa, ''), p.monto, 0::numeric, p.orden_id, p.anulado
    from public.pagos p join public.ordenes o on o.id = p.orden_id left join public.vehiculos v on v.id = o.vehiculo_id, c
   where p.cuenta_id = c.id and p.fecha between greatest(c.fecha_inicio, p_desde) and p_hasta
  union all
  select m.fecha, m.creado,
         case m.tipo when 'deposito_banco' then 'Depósito de efectivo' when 'pago_qr' then 'Pago por QR' else 'Reposición de caja chica' end,
         s.nombre || ' · ' || m.concepto,
         case when m.tipo = 'deposito_banco' then m.monto else 0 end,
         case when m.tipo <> 'deposito_banco' then m.monto else 0 end, m.id, m.anulado
    from public.caja_movimientos m join public.sucursales s on s.id = m.sucursal_id, c
   where m.cuenta_id = c.id and m.tipo in ('deposito_banco','pago_qr','reposicion_caja_chica')
     and m.fecha between greatest(c.fecha_inicio, p_desde) and p_hasta
  union all
  select b.fecha, b.creado, initcap(b.tipo), b.concepto,
         case when b.cuenta_destino = c.id then b.monto else 0 end,
         case when b.cuenta_origen  = c.id then b.monto else 0 end, b.id, b.anulado
    from public.banco_movimientos b, c
   where (b.cuenta_origen = c.id or b.cuenta_destino = c.id) and b.fecha between greatest(c.fecha_inicio, p_desde) and p_hasta
  union all
  select x.* from public.cuentas c2, public.movimientos_cuenta_extra(c2.id, greatest(c2.fecha_inicio, p_desde), p_hasta) x
   where c2.id = p_cuenta
$$;

create or replace function public.puede_ver_cuenta(p_cuenta uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_socio() or exists (
    select 1 from public.cuentas c where c.id = p_cuenta and c.sucursal_id is not null
      and c.sucursal_id = public.mi_sucursal() and public.puede('caja'))
$$;

-- Saldo de una cuenta al final del día indicado
create or replace function public.saldo_cuenta(p_cuenta uuid, p_hasta date) returns numeric
language sql stable security definer set search_path = public as $$
  select c.saldo_inicial + coalesce((
    select sum(m.entrada - m.salida) from public.movimientos_cuenta(c.id, c.fecha_inicio, p_hasta) m where not m.anulado), 0)
  from public.cuentas c where c.id = p_cuenta
$$;

-- Para las pantallas: cuentas con su saldo de hoy (cada uno ve solo las que le corresponden)
create or replace function public.cuentas_con_saldo()
returns table (id uuid, nombre text, tipo text, banco text, numero text, sucursal_id uuid, saldo numeric, activa boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.nombre, c.tipo, c.banco, c.numero, c.sucursal_id, public.saldo_cuenta(c.id, public.hoy_bo()), c.activa
  from public.cuentas c
  where public.puede_ver_cuenta(c.id)
  order by case c.tipo when 'qr_sucursal' then 0 when 'programa' then 1 when 'ahorro' then 2 else 3 end, c.nombre
$$;

-- Detalle de movimientos para la pantalla (con control de permiso)
create or replace function public.detalle_cuenta(p_cuenta uuid, p_desde date, p_hasta date)
returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
language sql stable security definer set search_path = public as $$
  select * from public.movimientos_cuenta(p_cuenta, p_desde, p_hasta)
  where public.puede_ver_cuenta(p_cuenta)
  order by creado desc
$$;

-- Lista simple de cuentas activas (sin saldos) para elegir dónde depositó un cliente o la sucursal
create or replace function public.cuentas_para_deposito()
returns table (id uuid, nombre text, tipo text, sucursal_id uuid)
language sql stable security definer set search_path = public as $$
  select id, nombre, tipo, sucursal_id from public.cuentas
  where activa and public.puede('caja')
  order by case tipo when 'qr_sucursal' then 0 when 'programa' then 1 when 'ahorro' then 2 else 3 end, nombre
$$;

-- Cobros por QR/depósito y depósitos que ya existían sin cuenta: van a la cuenta QR de su sucursal
do $$
begin
  perform set_config('gasbol.migracion', '1', true);
  update public.pagos p set cuenta_id = public.cuenta_qr_sucursal(p.sucursal_id)
   where p.forma in ('qr','deposito') and p.cuenta_id is null;
  update public.caja_movimientos m set cuenta_id = public.cuenta_qr_sucursal(m.sucursal_id)
   where m.tipo = 'deposito_banco' and m.cuenta_id is null;
  perform set_config('gasbol.migracion', '0', true);
end $$;

-- ---------------------------------------------------------------------
-- 6. CIERRE DIARIO CON DOBLE FIRMA (regla 5)
-- ---------------------------------------------------------------------
-- Lo que debería haber hoy:
--   EFECTIVO: lo contado en el cierre anterior + efectivo cobrado − depósitos al banco
--   QR: saldo de la cuenta QR de la sucursal al cierre de ayer + entradas de hoy − salidas de hoy
create or replace function public.resumen_caja(p_sucursal uuid, p_fecha date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  ini numeric; ef numeric; qr numeric; dep numeric; n int;
  banco numeric; pag_ef numeric; rep_ef numeric; pag_qr numeric; rep_qr numeric; rep_ext numeric;
  cqr uuid; qr_ini numeric := 0; qr_ent numeric := 0; qr_sal numeric := 0; cqr_nombre text;
  cc_gas numeric; cc_rep numeric; cc_fin numeric;
begin
  if not (public.puede('caja') and public.puede_sucursal(p_sucursal)) then
    raise exception 'Sin permiso para ver la caja de esta sucursal';
  end if;
  select contado into ini from public.cierres_caja
   where sucursal_id = p_sucursal and fecha < p_fecha and estado in ('pendiente_socio','cerrado')
   order by fecha desc limit 1;
  select coalesce(sum(monto) filter (where forma = 'efectivo'),0),
         coalesce(sum(monto) filter (where forma = 'qr'),0),
         coalesce(sum(monto) filter (where forma = 'deposito'),0),
         count(*)
    into ef, qr, dep, n
    from public.pagos where sucursal_id = p_sucursal and fecha = p_fecha and not anulado;

  select coalesce(sum(monto) filter (where tipo = 'deposito_banco'),0),
         coalesce(sum(monto) filter (where tipo = 'pago_efectivo'),0),
         coalesce(sum(monto) filter (where tipo = 'reposicion_caja_chica' and origen = 'efectivo'),0),
         coalesce(sum(monto) filter (where tipo = 'pago_qr'),0),
         coalesce(sum(monto) filter (where tipo = 'reposicion_caja_chica' and origen = 'qr'),0),
         coalesce(sum(monto) filter (where tipo = 'reposicion_caja_chica' and origen = 'externo'),0),
         coalesce(sum(monto) filter (where tipo = 'gasto_caja_chica'),0),
         coalesce(sum(monto) filter (where tipo = 'reposicion_caja_chica'),0)
    into banco, pag_ef, rep_ef, pag_qr, rep_qr, rep_ext, cc_gas, cc_rep
    from public.caja_movimientos where sucursal_id = p_sucursal and fecha = p_fecha and not anulado;
  select coalesce(sum(case when tipo = 'reposicion_caja_chica' then monto when tipo = 'gasto_caja_chica' then -monto else 0 end),0)
    into cc_fin from public.caja_movimientos where sucursal_id = p_sucursal and fecha <= p_fecha and not anulado;

  cqr := public.cuenta_qr_sucursal(p_sucursal);
  if cqr is not null then
    select nombre into cqr_nombre from public.cuentas where id = cqr;
    qr_ini := public.saldo_cuenta(cqr, p_fecha - 1);
    select coalesce(sum(entrada),0), coalesce(sum(salida),0) into qr_ent, qr_sal
      from public.movimientos_cuenta(cqr, p_fecha, p_fecha) where not anulado;
  end if;

  return jsonb_build_object(
    -- EFECTIVO
    'saldo_inicial', coalesce(ini,0), 'efectivo', ef,
    'depositos_banco', banco, 'pagos_efectivo', pag_ef, 'repos_efectivo', rep_ef,
    'salidas_efectivo', banco + pag_ef + rep_ef,
    'esperado', public.efectivo_esperado(p_sucursal, p_fecha),
    -- QR (cuenta de la sucursal)
    'cuenta_qr_id', cqr, 'cuenta_qr', cqr_nombre, 'qr', qr, 'deposito', dep, 'cobros', n,
    'qr_saldo_inicial', qr_ini, 'qr_entradas', qr_ent, 'qr_salidas', qr_sal,
    'qr_pagos', pag_qr, 'qr_repos', rep_qr, 'qr_otras_salidas', qr_sal - pag_qr - rep_qr,
    'qr_esperado', qr_ini + qr_ent - qr_sal,
    -- CAJA CHICA
    'saldo_caja_chica', public.saldo_caja_chica(p_sucursal),
    'cc_saldo_inicial', cc_fin - cc_rep + cc_gas, 'cc_gastos', cc_gas, 'cc_reposiciones', cc_rep,
    'cc_repos_efectivo', rep_ef, 'cc_repos_qr', rep_qr, 'cc_repos_externo', rep_ext, 'cc_saldo_final', cc_fin);
end $$;

-- Primera firma: la secretaria (o quien tenga permiso de modificar Caja).
-- p_qr_banco = saldo que muestra la app del banco para la cuenta QR (opcional; si difiere, se explica)
drop function if exists public.firmar_cierre(uuid, numeric, text);
create or replace function public.firmar_cierre(p_sucursal uuid, p_contado numeric, p_explicacion text,
                                                p_qr_banco numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; v_id uuid; dif numeric; dif_qr numeric; f date := public.hoy_bo();
  ya public.cierres_caja;
begin
  if not (public.puede('caja','editar') and public.puede_sucursal(p_sucursal)) then
    raise exception 'Sin permiso para cerrar la caja de esta sucursal';
  end if;
  if p_contado is null or p_contado < 0 then raise exception 'Escribe el efectivo contado'; end if;
  select * into ya from public.cierres_caja where sucursal_id = p_sucursal and fecha = f;
  if ya.estado in ('pendiente_socio','cerrado') then raise exception 'La caja de hoy ya fue cerrada'; end if;
  r := public.resumen_caja(p_sucursal, f);
  dif := p_contado - (r->>'esperado')::numeric;
  dif_qr := case when p_qr_banco is null then null else p_qr_banco - (r->>'qr_esperado')::numeric end;
  if (dif <> 0 or coalesce(dif_qr,0) <> 0) and coalesce(btrim(p_explicacion),'') = '' then
    raise exception 'Hay diferencia (efectivo Bs %, QR Bs %): escribe la explicación', dif, coalesce(dif_qr,0);
  end if;
  insert into public.cierres_caja (sucursal_id, fecha, saldo_inicial, efectivo_cobrado, qr_cobrado, deposito_cobrado,
      depositos_banco, esperado, contado, diferencia, explicacion, estado, secretaria_id, firma_secretaria,
      socio_id, firma_socio, comentario_socio,
      cuenta_qr_id, qr_saldo_inicial, qr_entradas, qr_salidas, qr_esperado, qr_banco, qr_diferencia,
      pagos_efectivo, repos_efectivo, qr_pagos, cc_saldo_final)
  values (p_sucursal, f, (r->>'saldo_inicial')::numeric, (r->>'efectivo')::numeric, (r->>'qr')::numeric,
      (r->>'deposito')::numeric, (r->>'depositos_banco')::numeric, (r->>'esperado')::numeric, p_contado, dif,
      nullif(btrim(p_explicacion),''), 'pendiente_socio', auth.uid(), now(), null, null, null,
      nullif(r->>'cuenta_qr_id','')::uuid, (r->>'qr_saldo_inicial')::numeric, (r->>'qr_entradas')::numeric,
      (r->>'qr_salidas')::numeric, (r->>'qr_esperado')::numeric, p_qr_banco, dif_qr,
      (r->>'pagos_efectivo')::numeric, (r->>'repos_efectivo')::numeric, (r->>'qr_pagos')::numeric, (r->>'cc_saldo_final')::numeric)
  on conflict (sucursal_id, fecha) do update set
      saldo_inicial = excluded.saldo_inicial, efectivo_cobrado = excluded.efectivo_cobrado, qr_cobrado = excluded.qr_cobrado,
      deposito_cobrado = excluded.deposito_cobrado, depositos_banco = excluded.depositos_banco, esperado = excluded.esperado,
      contado = excluded.contado, diferencia = excluded.diferencia, explicacion = excluded.explicacion,
      estado = 'pendiente_socio', secretaria_id = excluded.secretaria_id, firma_secretaria = excluded.firma_secretaria,
      socio_id = null, firma_socio = null,
      cuenta_qr_id = excluded.cuenta_qr_id, qr_saldo_inicial = excluded.qr_saldo_inicial, qr_entradas = excluded.qr_entradas,
      qr_salidas = excluded.qr_salidas, qr_esperado = excluded.qr_esperado, qr_banco = excluded.qr_banco,
      qr_diferencia = excluded.qr_diferencia, pagos_efectivo = excluded.pagos_efectivo,
      repos_efectivo = excluded.repos_efectivo, qr_pagos = excluded.qr_pagos, cc_saldo_final = excluded.cc_saldo_final
  returning id into v_id;
  return v_id;
end $$;

-- Segunda firma: un socio distinto de quien hizo el cierre. También puede devolverlo.
create or replace function public.firmar_cierre_socio(p_cierre uuid, p_aprobar boolean, p_comentario text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.cierres_caja;
begin
  if not public.es_socio() then raise exception 'Solo un socio firma el cierre'; end if;
  select * into c from public.cierres_caja where id = p_cierre;
  if c.estado <> 'pendiente_socio' then raise exception 'Este cierre no está esperando firma'; end if;
  if c.secretaria_id = auth.uid() then
    raise exception 'La segunda firma debe ser de otra persona: quien hizo el cierre no puede firmarlo como socio';
  end if;
  if p_aprobar then
    update public.cierres_caja set estado = 'cerrado', socio_id = auth.uid(), firma_socio = now(),
      comentario_socio = nullif(btrim(p_comentario),'') where id = p_cierre;
  else
    if coalesce(btrim(p_comentario),'') = '' then raise exception 'Escribe por qué devuelves el cierre'; end if;
    update public.cierres_caja set estado = 'devuelto', socio_id = auth.uid(), firma_socio = now(),
      comentario_socio = p_comentario where id = p_cierre;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 7. FUNCIONES PARA LAS PANTALLAS
-- ---------------------------------------------------------------------
-- Historial de un vehículo en ambas sucursales (sin montos)
create or replace function public.historial_vehiculo(p_vehiculo uuid)
returns table (id uuid, numero bigint, fecha timestamptz, sucursal text, servicio text, estado text,
               tecnico text, anulado boolean, propia boolean)
language sql stable security definer set search_path = public as $$
  select o.id, o.numero, o.fecha_recibido, s.nombre, coalesce(o.servicios_texto, sv.nombre, 'Venta'), o.estado, p.nombre, o.anulado,
         public.puede_sucursal(o.sucursal_id)
  from public.ordenes o
  join public.sucursales s on s.id = o.sucursal_id
  left join public.servicios sv on sv.id = o.servicio_id
  left join public.profiles p on p.id = o.tecnico_id
  where o.vehiculo_id = p_vehiculo and public.puede('vehiculos')
  order by o.fecha_recibido desc
$$;

-- Productos para cargar en una orden (sin costos), con el stock de la sucursal
create or replace function public.productos_para_orden(p_sucursal uuid)
returns table (id uuid, codigo text, nombre text, lleva_serie boolean, precio numeric, stock numeric)
language sql stable security definer set search_path = public as $$
  select pr.id, pr.codigo, pr.nombre, pr.lleva_serie,
         case when public.es_taller() then null else pr.precio end,
         coalesce(st.cantidad, 0)
  from public.productos pr
  left join public.stock st on st.producto_id = pr.id and st.sucursal_id = p_sucursal
  where pr.activo and (public.puede('ordenes') or public.puede('inventario'))
    and public.puede_sucursal(p_sucursal)
  order by pr.nombre
$$;

-- ----- Técnico y ayudante: ven y trabajan SOLO sus órdenes, sin montos -----
create or replace function public.mis_ordenes()
returns table (id uuid, numero bigint, estado text, fecha_recibido timestamptz, placa text, cliente text,
               servicio text, observaciones text, obs_tecnico text, soy_ayudante boolean, cilindros text)
language sql stable security definer set search_path = public as $$
  select o.id, o.numero, o.estado, o.fecha_recibido, v.placa, c.nombre, coalesce(o.servicios_texto, sv.nombre), o.observaciones, o.obs_tecnico,
         o.ayudante_id = auth.uid(),
         (select string_agg('Cil. ' || ci.posicion || coalesce(' (' || ci.tamano || ')',''), ', ' order by ci.posicion)
            from public.cilindros ci where ci.id = any(o.cilindros_ids))
  from public.ordenes o
  join public.vehiculos v on v.id = o.vehiculo_id
  join public.clientes c on c.id = o.cliente_id
  left join public.servicios sv on sv.id = o.servicio_id
  where (o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid())
    and not o.anulado and o.tipo = 'taller'
    and (o.estado in ('recibido','en_trabajo')
         or (o.fecha_terminado is not null and o.fecha_terminado > now() - interval '3 days'))
  order by case o.estado when 'en_trabajo' then 0 when 'recibido' then 1 else 2 end, o.fecha_recibido
$$;

create or replace function public.orden_taller(p_orden uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o public.ordenes; r jsonb;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or not (o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid()) then
    raise exception 'Esta orden no está asignada a ti';
  end if;
  select jsonb_build_object(
    'id', o.id, 'numero', o.numero, 'estado', o.estado, 'sucursal_id', o.sucursal_id,
    'placa', v.placa, 'tipo_kit', v.tipo_kit, 'cliente', c.nombre, 'servicio', coalesce(o.servicios_texto, sv.nombre),
    'observaciones', o.observaciones, 'obs_tecnico', o.obs_tecnico,
    'soy_ayudante', o.ayudante_id = auth.uid(),
    'cilindros', (select coalesce(jsonb_agg(jsonb_build_object('posicion', ci.posicion, 'tamano', ci.tamano, 'nro_serie', ci.nro_serie) order by ci.posicion), '[]')
                    from public.cilindros ci where ci.id = any(o.cilindros_ids)),
    'repuestos', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'producto', p.nombre, 'codigo', p.codigo,
                    'cantidad', r.cantidad, 'nro_serie', r.nro_serie, 'anulado', r.anulado, 'vendido', r.vendido, 'mio', r.creado_por = auth.uid())
                    order by r.creado), '[]')
                  from public.orden_repuestos r join public.productos p on p.id = r.producto_id where r.orden_id = o.id))
  into r
  from public.vehiculos v
  join public.clientes c on c.id = v.cliente_id
  left join public.servicios sv on sv.id = o.servicio_id
  where v.id = o.vehiculo_id;
  return r;
end $$;

create or replace function public.taller_cambiar_estado(p_orden uuid, p_estado text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.tecnico_id is distinct from auth.uid() then raise exception 'Solo el técnico asignado cambia el estado'; end if;
  if not ((o.estado = 'recibido' and p_estado = 'en_trabajo') or (o.estado = 'en_trabajo' and p_estado = 'terminado')) then
    raise exception 'Cambio de estado no permitido';
  end if;
  update public.ordenes set estado = p_estado where id = p_orden;
end $$;

create or replace function public.taller_agregar_repuesto(p_orden uuid, p_producto uuid, p_cantidad numeric, p_serie text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if not (o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid()) then raise exception 'Esta orden no está asignada a ti'; end if;
  if o.estado not in ('recibido','en_trabajo') then raise exception 'La orden ya está terminada: pide a la secretaria que cargue el repuesto'; end if;
  insert into public.orden_repuestos (orden_id, producto_id, cantidad, nro_serie, vendido) values (p_orden, p_producto, p_cantidad, p_serie, false);
end $$;

create or replace function public.taller_anular_repuesto(p_linea uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.orden_repuestos; o public.ordenes;
begin
  select * into r from public.orden_repuestos where id = p_linea;
  select * into o from public.ordenes where id = r.orden_id;
  if r.creado_por is distinct from auth.uid() or r.vendido then raise exception 'Solo puedes quitar los repuestos que tú cargaste'; end if;
  if o.estado not in ('recibido','en_trabajo') then raise exception 'La orden ya está terminada'; end if;
  update public.orden_repuestos set anulado = true, motivo_anulacion = p_motivo where id = p_linea;
end $$;

create or replace function public.taller_observacion(p_orden uuid, p_texto text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if not (o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid()) then raise exception 'Esta orden no está asignada a ti'; end if;
  update public.ordenes set obs_tecnico = p_texto where id = p_orden;
end $$;

-- ---------------------------------------------------------------------
-- 8. AUDITORÍA DE LAS TABLAS NUEVAS
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['ordenes','orden_servicios','orden_repuestos','precios_programa','pagos','caja_movimientos','cierres_caja','cuentas','banco_movimientos','gasto_grupos','gasto_conceptos']
  loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 9. PERMISOS (RLS). Técnicos y ayudantes usan solo las funciones de arriba.
-- ---------------------------------------------------------------------
alter table public.ordenes                enable row level security;
alter table public.orden_repuestos        enable row level security;
alter table public.orden_servicios        enable row level security;
alter table public.precios_programa       enable row level security;
alter table public.movimientos_inventario enable row level security;
alter table public.pagos                  enable row level security;
alter table public.caja_movimientos       enable row level security;
alter table public.cierres_caja           enable row level security;
alter table public.cuentas                enable row level security;
alter table public.gasto_grupos           enable row level security;
alter table public.gasto_conceptos        enable row level security;

-- Clasificación de gastos: todos los usuarios activos la ven; solo socios la cambian
drop policy if exists ggr_leer on public.gasto_grupos;
create policy ggr_leer on public.gasto_grupos for select to authenticated using (public.mi_rol() is not null);
drop policy if exists ggr_crear on public.gasto_grupos;
create policy ggr_crear on public.gasto_grupos for insert to authenticated with check (public.es_socio());
drop policy if exists ggr_editar on public.gasto_grupos;
create policy ggr_editar on public.gasto_grupos for update to authenticated using (public.es_socio()) with check (public.es_socio());
drop policy if exists gco_leer on public.gasto_conceptos;
create policy gco_leer on public.gasto_conceptos for select to authenticated using (public.mi_rol() is not null);
drop policy if exists gco_crear on public.gasto_conceptos;
create policy gco_crear on public.gasto_conceptos for insert to authenticated with check (public.es_socio());
drop policy if exists gco_editar on public.gasto_conceptos;
create policy gco_editar on public.gasto_conceptos for update to authenticated using (public.es_socio()) with check (public.es_socio());
alter table public.banco_movimientos      enable row level security;

-- Cuentas: el socio ve y administra todas; la sucursal ve solo su cuenta QR
drop policy if exists cta_leer on public.cuentas;
create policy cta_leer on public.cuentas for select to authenticated using (public.puede_ver_cuenta(id));
drop policy if exists cta_crear on public.cuentas;
create policy cta_crear on public.cuentas for insert to authenticated with check (public.es_socio());
drop policy if exists cta_editar on public.cuentas;
create policy cta_editar on public.cuentas for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Transferencias, retiros e ingresos entre cuentas: solo socios
drop policy if exists bmov_leer on public.banco_movimientos;
create policy bmov_leer on public.banco_movimientos for select to authenticated using (public.es_socio());
drop policy if exists bmov_crear on public.banco_movimientos;
create policy bmov_crear on public.banco_movimientos for insert to authenticated with check (public.es_socio());
drop policy if exists bmov_editar on public.banco_movimientos;
create policy bmov_editar on public.banco_movimientos for update to authenticated using (public.es_socio()) with check (public.es_socio());

drop policy if exists ord_leer on public.ordenes;
create policy ord_leer on public.ordenes for select to authenticated using (
  (public.puede('ordenes') or public.puede('caja')) and not public.es_taller() and public.puede_sucursal(sucursal_id));
drop policy if exists ord_crear on public.ordenes;
create policy ord_crear on public.ordenes for insert to authenticated with check (
  public.puede('ordenes','editar') and not public.es_taller() and public.puede_sucursal(sucursal_id));
drop policy if exists ord_editar on public.ordenes;
create policy ord_editar on public.ordenes for update to authenticated
  using (public.puede('ordenes','editar') and not public.es_taller() and public.puede_sucursal(sucursal_id))
  with check (public.puede('ordenes','editar') and not public.es_taller() and public.puede_sucursal(sucursal_id));

drop policy if exists rep_leer on public.orden_repuestos;
create policy rep_leer on public.orden_repuestos for select to authenticated using (
  exists (select 1 from public.ordenes o where o.id = orden_id));
drop policy if exists rep_crear on public.orden_repuestos;
create policy rep_crear on public.orden_repuestos for insert to authenticated with check (
  public.puede('ordenes','editar') and not public.es_taller() and exists (select 1 from public.ordenes o where o.id = orden_id));
drop policy if exists rep_editar on public.orden_repuestos;
create policy rep_editar on public.orden_repuestos for update to authenticated
  using (public.puede('ordenes','editar') and not public.es_taller())
  with check (public.puede('ordenes','editar') and not public.es_taller());

drop policy if exists osv_leer on public.orden_servicios;
create policy osv_leer on public.orden_servicios for select to authenticated using (
  exists (select 1 from public.ordenes o where o.id = orden_id));
drop policy if exists osv_crear on public.orden_servicios;
create policy osv_crear on public.orden_servicios for insert to authenticated with check (
  public.puede('ordenes','editar') and not public.es_taller() and exists (select 1 from public.ordenes o where o.id = orden_id));
drop policy if exists osv_editar on public.orden_servicios;
create policy osv_editar on public.orden_servicios for update to authenticated
  using (public.puede('ordenes','editar') and not public.es_taller())
  with check (public.puede('ordenes','editar') and not public.es_taller());

-- Precios del programa: todos los usuarios activos los ven; solo socios los cargan
drop policy if exists pprog_leer on public.precios_programa;
create policy pprog_leer on public.precios_programa for select to authenticated using (public.mi_rol() is not null);
drop policy if exists pprog_crear on public.precios_programa;
create policy pprog_crear on public.precios_programa for insert to authenticated with check (public.es_socio());
drop policy if exists pprog_editar on public.precios_programa;
create policy pprog_editar on public.precios_programa for update to authenticated using (public.es_socio()) with check (public.es_socio());

drop policy if exists movinv_leer on public.movimientos_inventario;
create policy movinv_leer on public.movimientos_inventario for select to authenticated using (
  public.puede('inventario') and public.puede_sucursal(sucursal_id));

drop policy if exists pag_leer on public.pagos;
create policy pag_leer on public.pagos for select to authenticated using (
  (public.puede('caja') or public.puede('ordenes')) and not public.es_taller() and public.puede_sucursal(sucursal_id));
drop policy if exists pag_crear on public.pagos;
create policy pag_crear on public.pagos for insert to authenticated with check (
  public.puede('caja','editar') and not public.es_taller() and public.puede_sucursal(sucursal_id));
drop policy if exists pag_editar on public.pagos;
create policy pag_editar on public.pagos for update to authenticated
  using (public.puede('caja','editar') and public.puede_sucursal(sucursal_id))
  with check (public.puede('caja','editar') and public.puede_sucursal(sucursal_id));

drop policy if exists cajam_leer on public.caja_movimientos;
create policy cajam_leer on public.caja_movimientos for select to authenticated using (
  public.puede('caja') and public.puede_sucursal(sucursal_id));
drop policy if exists cajam_crear on public.caja_movimientos;
create policy cajam_crear on public.caja_movimientos for insert to authenticated with check (
  public.puede('caja','editar') and public.puede_sucursal(sucursal_id));
drop policy if exists cajam_editar on public.caja_movimientos;
create policy cajam_editar on public.caja_movimientos for update to authenticated
  using (public.puede('caja','editar') and public.puede_sucursal(sucursal_id))
  with check (public.puede('caja','editar') and public.puede_sucursal(sucursal_id));

-- Los cierres solo se crean y firman con las funciones firmar_cierre / firmar_cierre_socio
drop policy if exists cierre_leer on public.cierres_caja;
create policy cierre_leer on public.cierres_caja for select to authenticated using (
  public.puede('caja') and public.puede_sucursal(sucursal_id));

-- =====================================================================
-- FIN FASE 2. Si ves "Success. No rows returned", quedó instalada.
-- =====================================================================
