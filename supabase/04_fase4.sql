-- =====================================================================
--  APP DE CONTROL GASBOL S.R.L. — FASE 4: DINERO QUE ENTRA Y SALE
--  Pegar COMPLETO en Supabase → SQL Editor → Run (después de las fases 1, 2 y 3).
--  Se puede volver a ejecutar sin perder datos.
--  Crea: cobros al programa del gobierno (envíos, observaciones, pagos),
--  proveedores y compras con aprobación de los socios, pagos a proveedores
--  y de gastos fijos, y el flujo de caja de las próximas 4 semanas.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. AJUSTES A LA FASE 2: la orden del programa pasa a "cobrada" solo con
--    el pago del programa; las cuentas suman los movimientos de esta fase.
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 1. PARÁMETROS NUEVOS
-- ---------------------------------------------------------------------
alter table public.configuracion add column if not exists dias_pago_programa int not null default 30;
alter table public.gastos_fijos  add column if not exists dia_pago int not null default 5;
alter table public.gastos_fijos drop constraint if exists gastos_fijos_dia_pago_chk;
alter table public.gastos_fijos add constraint gastos_fijos_dia_pago_chk check (dia_pago between 1 and 31);

-- =====================================================================
-- 2. PROGRAMA DEL GOBIERNO
--    Cada orden del programa enviada genera un "cobro al programa":
--    enviado → (observado → enviado) → pagado. El pago del programa entra
--    a la cuenta elegida (normalmente la Cuenta del programa) y, recién
--    entonces, la orden pasa a "cobrada" (regla 11).
-- =====================================================================
create table if not exists public.programa_pagos (
  id               uuid primary key default gen_random_uuid(),
  fecha            date not null default public.hoy_bo(),
  cuenta_id        uuid not null references public.cuentas(id),
  monto            numeric(12,2) not null default 0,
  referencia       text,
  comprobante      text,
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text
);

create table if not exists public.programa_cobros (
  id               uuid primary key default gen_random_uuid(),
  orden_id         uuid not null references public.ordenes(id),
  sucursal_id      uuid not null references public.sucursales(id),
  monto            numeric(12,2) not null check (monto >= 0),
  fecha_envio      date not null default public.hoy_bo(),
  estado           text not null default 'enviado' check (estado in ('enviado','observado','pagado','anulado')),
  observacion      text,
  fecha_observado  date,
  documentos       text[] not null default '{}',
  pago_id          uuid references public.programa_pagos(id),
  monto_pagado     numeric(12,2),
  fecha_pago       date,
  motivo_anulacion text,
  creado           timestamptz not null default now()
);
create unique index if not exists uq_programa_cobro_activo on public.programa_cobros(orden_id) where estado <> 'anulado';

-- Bloquea cambios peligrosos en una orden ya pagada por el programa
create or replace function public.trg_ordenes_programa_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('gasbol.programa_pago', true),'0') = '1' then return new; end if;
  if old.estado = 'enviado_programa' and new.estado = 'terminado'
     and exists (select 1 from public.programa_cobros where orden_id = new.id and estado = 'pagado') then
    raise exception 'El programa ya pagó esta orden; no puede volver a "terminado"';
  end if;
  if new.anulado and not old.anulado
     and exists (select 1 from public.programa_cobros where orden_id = new.id and estado = 'pagado') then
    raise exception 'El programa ya pagó esta orden; primero anula el pago del programa';
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_programa_guard on public.ordenes;
create trigger trg_ordenes_programa_guard before update on public.ordenes
  for each row execute function public.trg_ordenes_programa_guard();

-- Mantiene el cobro al programa al día con la orden
create or replace function public.trg_ordenes_programa_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.anulado and not old.anulado then
    update public.programa_cobros set estado = 'anulado', motivo_anulacion = 'Orden anulada'
     where orden_id = new.id and estado in ('enviado','observado');
    return new;
  end if;
  if new.estado = 'enviado_programa' and old.estado = 'terminado' then
    if not exists (select 1 from public.programa_cobros where orden_id = new.id and estado <> 'anulado') then
      insert into public.programa_cobros (orden_id, sucursal_id, monto, fecha_envio)
      values (new.id, new.sucursal_id, new.monto_programa, public.hoy_bo());
    end if;
  elsif old.estado = 'enviado_programa' and new.estado = 'terminado' then
    update public.programa_cobros set estado = 'anulado', motivo_anulacion = 'La orden volvió a "terminado"'
     where orden_id = new.id and estado in ('enviado','observado');
  end if;
  return new;
end $$;
drop trigger if exists trg_ordenes_programa_sync on public.ordenes;
create trigger trg_ordenes_programa_sync after update on public.ordenes
  for each row execute function public.trg_ordenes_programa_sync();

-- Órdenes del programa enviadas antes de esta fase: se cargan como "enviado"
insert into public.programa_cobros (orden_id, sucursal_id, monto, fecha_envio)
select o.id, o.sucursal_id, o.monto_programa, (o.fecha_enviado_programa at time zone 'America/La_Paz')::date
  from public.ordenes o
 where o.es_programa and not o.anulado and o.fecha_enviado_programa is not null and o.monto_programa > 0
   and o.estado in ('enviado_programa','entregado')
   and not exists (select 1 from public.programa_cobros c where c.orden_id = o.id);

-- Marcar órdenes terminadas como enviadas al programa (con la fecha real del envío)
create or replace function public.programa_enviar(p_ordenes uuid[], p_fecha date default null) returns int
language plpgsql security definer set search_path = public as $$
declare o public.ordenes; n int := 0; f date := coalesce(p_fecha, public.hoy_bo());
begin
  if not public.puede('programa','editar') then raise exception 'No tienes permiso para enviar al programa'; end if;
  if f > public.hoy_bo() then raise exception 'La fecha de envío no puede ser futura'; end if;
  for o in select * from public.ordenes where id = any(p_ordenes) loop
    if not public.es_socio() and o.sucursal_id <> public.mi_sucursal() then raise exception 'La orden N° % es de otra sucursal', o.numero; end if;
    if not o.es_programa or o.estado <> 'terminado' or o.anulado then
      raise exception 'La orden N° % no está lista para enviar (debe ser del programa y estar terminada)', o.numero;
    end if;
    update public.ordenes set estado = 'enviado_programa' where id = o.id;
    update public.programa_cobros set fecha_envio = f where orden_id = o.id and estado = 'enviado';
    n := n + 1;
  end loop;
  return n;
end $$;

-- Observado / reenviado (p_estado = 'observado' o 'enviado')
create or replace function public.programa_marcar(p_cobro uuid, p_estado text, p_nota text, p_fecha date default null) returns void
language plpgsql security definer set search_path = public as $$
declare c public.programa_cobros;
begin
  if not public.puede('programa','editar') then raise exception 'No tienes permiso'; end if;
  select * into c from public.programa_cobros where id = p_cobro for update;
  if c.id is null then raise exception 'Cobro no encontrado'; end if;
  if not public.es_socio() and c.sucursal_id <> public.mi_sucursal() then raise exception 'Es de otra sucursal'; end if;
  if c.estado not in ('enviado','observado') then raise exception 'Este cobro ya está %', c.estado; end if;
  if p_estado = 'observado' then
    if coalesce(btrim(p_nota),'') = '' then raise exception 'Escribe qué observó el programa'; end if;
    update public.programa_cobros set estado = 'observado', observacion = p_nota, fecha_observado = coalesce(p_fecha, public.hoy_bo()) where id = c.id;
  elsif p_estado = 'enviado' then
    update public.programa_cobros set estado = 'enviado', fecha_envio = coalesce(p_fecha, public.hoy_bo()),
      observacion = case when coalesce(btrim(p_nota),'') = '' then observacion else p_nota end where id = c.id;
  else raise exception 'Estado no válido';
  end if;
end $$;

-- Agregar documentos (rutas de archivos en el almacenamiento "comprobantes")
create or replace function public.programa_documentos(p_cobro uuid, p_rutas text[]) returns void
language plpgsql security definer set search_path = public as $$
declare c public.programa_cobros;
begin
  if not public.puede('programa','editar') then raise exception 'No tienes permiso'; end if;
  select * into c from public.programa_cobros where id = p_cobro;
  if c.id is null then raise exception 'Cobro no encontrado'; end if;
  if not public.es_socio() and c.sucursal_id <> public.mi_sucursal() then raise exception 'Es de otra sucursal'; end if;
  update public.programa_cobros set documentos = documentos || p_rutas where id = c.id;
end $$;

-- Registrar un pago del programa (puede cubrir varias órdenes). Solo socios.
-- p = {fecha, cuenta_id, referencia, comprobante, items:[{cobro_id, monto}]}
create or replace function public.registrar_pago_programa(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid; it jsonb; c public.programa_cobros; total numeric := 0; m numeric; f date;
begin
  if not public.es_socio() then raise exception 'Solo un socio registra los pagos del programa'; end if;
  f := coalesce((p->>'fecha')::date, public.hoy_bo());
  if f > public.hoy_bo() then raise exception 'La fecha del pago no puede ser futura'; end if;
  if (p->>'cuenta_id') is null or not exists (select 1 from public.cuentas where id = (p->>'cuenta_id')::uuid and activa) then
    raise exception 'Elige la cuenta donde entró el pago';
  end if;
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Elige las órdenes que pagó el programa'; end if;
  insert into public.programa_pagos (fecha, cuenta_id, referencia, comprobante)
  values (f, (p->>'cuenta_id')::uuid, nullif(btrim(p->>'referencia'),''), nullif(p->>'comprobante',''))
  returning id into pid;
  perform set_config('gasbol.programa_pago', '1', true);
  for it in select * from jsonb_array_elements(p->'items') loop
    select * into c from public.programa_cobros where id = (it->>'cobro_id')::uuid for update;
    if c.id is null or c.estado not in ('enviado','observado') then raise exception 'Una de las órdenes ya no está por cobrar'; end if;
    m := coalesce((it->>'monto')::numeric, c.monto);
    if m <= 0 then raise exception 'El monto pagado debe ser mayor a 0'; end if;
    if m > c.monto then raise exception 'El monto pagado no puede ser mayor a lo que debe el programa (Bs %)', c.monto; end if;
    update public.programa_cobros set estado = 'pagado', pago_id = pid, monto_pagado = m, fecha_pago = f where id = c.id;
    update public.ordenes set estado = 'cobrado' where id = c.orden_id and estado = 'enviado_programa';
    total := total + m;
  end loop;
  perform set_config('gasbol.programa_pago', '0', true);
  update public.programa_pagos set monto = total where id = pid;
  return pid;
end $$;

-- Anular un pago del programa registrado por error (las órdenes vuelven a "por cobrar")
create or replace function public.anular_pago_programa(p_pago uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.programa_cobros;
begin
  if not public.es_socio() then raise exception 'Solo un socio puede anular'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  if not exists (select 1 from public.programa_pagos where id = p_pago and not anulado) then raise exception 'Pago no encontrado'; end if;
  perform set_config('gasbol.programa_pago', '1', true);
  for c in select * from public.programa_cobros where pago_id = p_pago loop
    update public.programa_cobros set estado = 'enviado', pago_id = null, monto_pagado = null, fecha_pago = null where id = c.id;
    update public.ordenes set estado = 'enviado_programa' where id = c.orden_id and estado = 'cobrado';
  end loop;
  perform set_config('gasbol.programa_pago', '0', true);
  update public.programa_pagos set anulado = true, motivo_anulacion = p_motivo where id = p_pago;
end $$;

-- Lista para la pantalla del programa
create or replace function public.programa_lista(p_sucursal uuid default null)
returns table (id uuid, orden_id uuid, numero bigint, sucursal_id uuid, sucursal text, placa text, cliente text, servicios text,
               monto numeric, fecha_envio date, dias int, estado text, observacion text, fecha_observado date,
               documentos text[], pago_id uuid, monto_pagado numeric, fecha_pago date, estado_orden text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
begin
  if not public.puede('programa') then raise exception 'No tienes acceso al programa'; end if;
  return query
  select c.id, c.orden_id, o.numero, c.sucursal_id, s.nombre, v.placa, coalesce(cl.nombre, o.cliente_nombre), o.servicios_texto,
         c.monto, c.fecha_envio, (coalesce(c.fecha_pago, public.hoy_bo()) - c.fecha_envio)::int, c.estado, c.observacion, c.fecha_observado,
         c.documentos, c.pago_id, c.monto_pagado, c.fecha_pago, o.estado
    from public.programa_cobros c
    join public.ordenes o on o.id = c.orden_id
    join public.sucursales s on s.id = c.sucursal_id
    left join public.vehiculos v on v.id = o.vehiculo_id
    left join public.clientes cl on cl.id = o.cliente_id
   where c.estado <> 'anulado' and (suc is null or c.sucursal_id = suc)
   order by c.fecha_envio, o.numero;
end $$;

-- Órdenes del programa terminadas que todavía no se enviaron
create or replace function public.programa_por_enviar(p_sucursal uuid default null)
returns table (orden_id uuid, numero bigint, sucursal text, placa text, cliente text, servicios text, monto numeric, terminado timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
begin
  if not public.puede('programa') then raise exception 'No tienes acceso al programa'; end if;
  return query
  select o.id, o.numero, s.nombre, v.placa, coalesce(cl.nombre, o.cliente_nombre), o.servicios_texto, o.monto_programa, o.fecha_terminado
    from public.ordenes o join public.sucursales s on s.id = o.sucursal_id
    left join public.vehiculos v on v.id = o.vehiculo_id left join public.clientes cl on cl.id = o.cliente_id
   where o.es_programa and not o.anulado and o.estado = 'terminado' and (suc is null or o.sucursal_id = suc)
   order by o.fecha_terminado;
end $$;

create or replace function public.resumen_programa(p_sucursal uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end; r jsonb;
begin
  if not public.puede('programa') then raise exception 'No tienes acceso al programa'; end if;
  select jsonb_build_object(
    'por_cobrar', coalesce(sum(monto) filter (where estado in ('enviado','observado')), 0),
    'ordenes', count(*) filter (where estado in ('enviado','observado')),
    'observadas', count(*) filter (where estado = 'observado'),
    'dias_promedio', coalesce(round(avg(public.hoy_bo() - fecha_envio) filter (where estado in ('enviado','observado'))), 0),
    'mas_30', count(*) filter (where estado in ('enviado','observado') and public.hoy_bo() - fecha_envio > 30),
    'pagado_mes', coalesce(sum(monto_pagado) filter (where estado = 'pagado' and fecha_pago >= date_trunc('month', public.hoy_bo())), 0),
    'por_enviar', (select count(*) from public.ordenes o where o.es_programa and not o.anulado and o.estado = 'terminado' and (suc is null or o.sucursal_id = suc)),
    'por_enviar_monto', (select coalesce(sum(o.monto_programa),0) from public.ordenes o where o.es_programa and not o.anulado and o.estado = 'terminado' and (suc is null or o.sucursal_id = suc))
  ) into r
  from public.programa_cobros where estado <> 'anulado' and (suc is null or sucursal_id = suc);
  return r;
end $$;

-- =====================================================================
-- 3. COMPRAS A PROVEEDORES CON APROBACIÓN
--    Desde el límite (Configuración) la compra necesita a los DOS socios.
--    Debajo del límite basta un socio. Si la registra un socio, su
--    registro cuenta como su aprobación.
-- =====================================================================
create table if not exists public.proveedores (
  id        uuid primary key default gen_random_uuid(),
  nombre    text not null unique,
  nit       text,
  telefono  text,
  contacto  text,
  activo    boolean not null default true,
  creado    timestamptz not null default now()
);

create sequence if not exists public.compras_numero_seq;
create table if not exists public.compras (
  id                    uuid primary key default gen_random_uuid(),
  numero                bigint not null default nextval('public.compras_numero_seq') unique,
  fecha                 date not null default public.hoy_bo(),
  sucursal_id           uuid not null references public.sucursales(id),
  proveedor_id          uuid not null references public.proveedores(id),
  tipo                  text not null check (tipo in ('inventario','gasto')),
  concepto_id           uuid references public.gasto_conceptos(id),
  detalle               text,
  monto_total           numeric(12,2) not null check (monto_total > 0),
  fecha_pago_prevista   date,
  estado                text not null default 'por_aprobar' check (estado in ('por_aprobar','aprobada','rechazada','anulada')),
  necesita_dos          boolean not null default false,
  aprobado1             uuid references auth.users(id),
  aprobado1_en          timestamptz,
  aprobado2             uuid references auth.users(id),
  aprobado2_en          timestamptz,
  recibida              boolean not null default false,
  fecha_recibida        timestamptz,
  comprobante           text,
  motivo                text,
  registrado_por        uuid default auth.uid() references auth.users(id),
  creado                timestamptz not null default now()
);

create table if not exists public.compra_items (
  id             uuid primary key default gen_random_uuid(),
  compra_id      uuid not null references public.compras(id),
  producto_id    uuid not null references public.productos(id),
  cantidad       numeric(12,2) not null check (cantidad > 0),
  costo_unitario numeric(12,2) not null check (costo_unitario >= 0)
);

-- Pagos de compras y de gastos fijos (los registra un socio)
--   origen 'cuenta': sale de una cuenta del banco (baja su saldo)
--   origen 'caja'  : ya se registró como pago en la caja de la sucursal (solo marca la deuda como pagada)
create table if not exists public.pagos_egresos (
  id               uuid primary key default gen_random_uuid(),
  fecha            date not null default public.hoy_bo(),
  tipo             text not null check (tipo in ('compra','gasto_fijo')),
  compra_id        uuid references public.compras(id),
  gasto_fijo_id    uuid references public.gastos_fijos(id),
  mes              date,
  monto            numeric(12,2) not null check (monto > 0),
  origen           text not null default 'cuenta' check (origen in ('cuenta','caja')),
  cuenta_id        uuid references public.cuentas(id),
  referencia       text,
  comprobante      text,
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text
);

create or replace function public.pagado_compra(p_compra uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(monto), 0) from public.pagos_egresos where compra_id = p_compra and not anulado
$$;
create or replace function public.pagado_gasto_fijo(p_gasto uuid, p_mes date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(monto), 0) from public.pagos_egresos
   where gasto_fijo_id = p_gasto and mes = date_trunc('month', p_mes)::date and not anulado
$$;

-- p = {sucursal_id, proveedor_id, tipo, concepto_id, detalle, monto_total, fecha_pago_prevista, comprobante,
--      items:[{producto_id, cantidad, costo_unitario}]}
create or replace function public.crear_compra(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  cid uuid; it jsonb; total numeric := 0; suc uuid; lim numeric; tipo text := p->>'tipo'; yo_socio boolean := public.es_socio();
begin
  if not public.puede('compras','editar') then raise exception 'No tienes permiso para registrar compras'; end if;
  suc := case when yo_socio then coalesce((p->>'sucursal_id')::uuid, public.mi_sucursal()) else public.mi_sucursal() end;
  if suc is null then raise exception 'Elige la sucursal'; end if;
  if (p->>'proveedor_id') is null then raise exception 'Elige el proveedor'; end if;
  if tipo = 'inventario' then
    if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Agrega los productos de la compra'; end if;
    select sum((x->>'cantidad')::numeric * (x->>'costo_unitario')::numeric) into total from jsonb_array_elements(p->'items') x;
  elsif tipo = 'gasto' then
    if (p->>'concepto_id') is null then raise exception 'Elige el grupo y el concepto del gasto'; end if;
    total := (p->>'monto_total')::numeric;
  else raise exception 'Tipo de compra no válido';
  end if;
  if coalesce(total, 0) <= 0 then raise exception 'El monto de la compra debe ser mayor a 0'; end if;
  select limite_compra_doble into lim from public.configuracion where id = 1;

  insert into public.compras (sucursal_id, proveedor_id, tipo, concepto_id, detalle, monto_total, fecha_pago_prevista, comprobante,
                              necesita_dos, aprobado1, aprobado1_en, estado)
  values (suc, (p->>'proveedor_id')::uuid, tipo, case when tipo = 'gasto' then (p->>'concepto_id')::uuid end,
          nullif(btrim(p->>'detalle'),''), round(total, 2), nullif(p->>'fecha_pago_prevista','')::date, nullif(p->>'comprobante',''),
          total >= lim, case when yo_socio then auth.uid() end, case when yo_socio then now() end,
          case when yo_socio and total < lim then 'aprobada' else 'por_aprobar' end)
  returning id into cid;

  if tipo = 'inventario' then
    for it in select * from jsonb_array_elements(p->'items') loop
      if (it->>'cantidad')::numeric <= 0 then raise exception 'Las cantidades deben ser mayores a 0'; end if;
      insert into public.compra_items (compra_id, producto_id, cantidad, costo_unitario)
      values (cid, (it->>'producto_id')::uuid, (it->>'cantidad')::numeric, (it->>'costo_unitario')::numeric);
    end loop;
  end if;
  return cid;
end $$;

create or replace function public.aprobar_compra(p_compra uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c public.compras;
begin
  if not public.es_socio() then raise exception 'Solo los socios aprueban compras'; end if;
  select * into c from public.compras where id = p_compra for update;
  if c.id is null or c.estado <> 'por_aprobar' then raise exception 'Esta compra no está por aprobar'; end if;
  if c.aprobado1 is null then
    update public.compras set aprobado1 = auth.uid(), aprobado1_en = now(),
      estado = case when c.necesita_dos then 'por_aprobar' else 'aprobada' end where id = c.id;
    return case when c.necesita_dos then 'Aprobada por ti. Falta la aprobación del otro socio.' else 'Compra aprobada.' end;
  end if;
  if c.aprobado1 = auth.uid() then raise exception 'Ya la aprobaste. Falta la aprobación del otro socio.'; end if;
  update public.compras set aprobado2 = auth.uid(), aprobado2_en = now(), estado = 'aprobada' where id = c.id;
  return 'Compra aprobada por los dos socios.';
end $$;

create or replace function public.rechazar_compra(p_compra uuid, p_motivo text, p_anular boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare c public.compras;
begin
  if not public.es_socio() then raise exception 'Solo un socio puede hacer esto'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  select * into c from public.compras where id = p_compra for update;
  if c.id is null or c.estado not in ('por_aprobar','aprobada') then raise exception 'Esta compra ya está %', c.estado; end if;
  if c.recibida or public.pagado_compra(c.id) > 0 then raise exception 'La compra ya se recibió o tiene pagos: no se puede anular'; end if;
  update public.compras set estado = case when p_anular then 'anulada' else 'rechazada' end, motivo = p_motivo where id = c.id;
end $$;

-- Recibir la mercadería: suma el stock de la sucursal y actualiza el costo del producto
create or replace function public.recibir_compra(p_compra uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.compras; it public.compra_items;
begin
  if not public.puede('compras','editar') then raise exception 'No tienes permiso'; end if;
  select * into c from public.compras where id = p_compra for update;
  if c.id is null then raise exception 'Compra no encontrada'; end if;
  if not public.es_socio() and c.sucursal_id <> public.mi_sucursal() then raise exception 'La compra es de otra sucursal'; end if;
  if c.tipo <> 'inventario' then raise exception 'Solo las compras de inventario se reciben'; end if;
  if c.estado <> 'aprobada' then raise exception 'La compra todavía no está aprobada'; end if;
  if c.recibida then raise exception 'La compra ya fue recibida'; end if;
  for it in select * from public.compra_items where compra_id = c.id loop
    perform public.mover_stock(it.producto_id, c.sucursal_id, it.cantidad, 'compra', null, 'Compra N° ' || c.numero);
    update public.productos set costo = it.costo_unitario where id = it.producto_id;
  end loop;
  update public.compras set recibida = true, fecha_recibida = now() where id = c.id;
end $$;

-- Gancho: notas de crédito del proveedor que rebajan lo que se le debe (módulo de finanzas)
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'credito_compra' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.credito_compra(p_compra uuid) returns numeric language sql stable as 'select 0::numeric'$f$;
  end if;
end $$;
-- Gancho: monto que se debe de un gasto fijo en un mes (presupuesto; el módulo de finanzas usa el monto real si se cargó)
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'monto_gasto_mes' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.monto_gasto_mes(p_gasto uuid, p_mes date) returns numeric language sql stable as
      'select monto_mensual from public.gastos_fijos where id = p_gasto'$f$;
  end if;
end $$;

create or replace function public.trg_pagos_egresos_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.compras; g public.gastos_fijos; saldo numeric;
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'anulado' - 'motivo_anulacion') <> (to_jsonb(old) - 'anulado' - 'motivo_anulacion') or old.anulado then
      raise exception 'Un pago registrado no se modifica; anúlalo y registra otro';
    end if;
    if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
    return new;
  end if;
  new.usuario := auth.uid(); new.creado := now(); new.anulado := false;
  if new.fecha > public.hoy_bo() then raise exception 'La fecha del pago no puede ser futura'; end if;
  if new.origen = 'cuenta' then
    if new.cuenta_id is null or not exists (select 1 from public.cuentas where id = new.cuenta_id and activa) then
      raise exception 'Elige la cuenta del banco de la que sale el pago';
    end if;
  else
    new.cuenta_id := null;
  end if;
  if new.tipo = 'compra' then
    select * into c from public.compras where id = new.compra_id;
    if c.id is null then raise exception 'Compra no encontrada'; end if;
    if c.estado <> 'aprobada' then raise exception 'Solo se pagan compras aprobadas'; end if;
    saldo := c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id);
    new.gasto_fijo_id := null; new.mes := null;
  else
    select * into g from public.gastos_fijos where id = new.gasto_fijo_id;
    if g.id is null then raise exception 'Gasto fijo no encontrado'; end if;
    if new.mes is null then raise exception 'Indica el mes que se paga'; end if;
    new.mes := date_trunc('month', new.mes)::date;
    if g.vigente_desde > (new.mes + interval '1 month - 1 day')::date or (g.vigente_hasta is not null and g.vigente_hasta < new.mes) then
      raise exception 'Ese gasto fijo no estaba vigente en ese mes';
    end if;
    saldo := public.monto_gasto_mes(g.id, new.mes) - public.pagado_gasto_fijo(g.id, new.mes);
    new.compra_id := null;
  end if;
  if new.monto > saldo then raise exception 'El pago (Bs %) es mayor a lo que falta pagar (Bs %)', new.monto, saldo; end if;
  return new;
end $$;
drop trigger if exists trg_pagos_egresos_validar on public.pagos_egresos;
create trigger trg_pagos_egresos_validar before insert or update on public.pagos_egresos
  for each row execute function public.trg_pagos_egresos_validar();

create or replace function public.compras_lista(p_sucursal uuid default null)
returns table (id uuid, numero bigint, fecha date, sucursal_id uuid, sucursal text, proveedor text, tipo text, concepto text,
               detalle text, monto_total numeric, pagado numeric, fecha_pago_prevista date, estado text, necesita_dos boolean,
               aprobado1 text, aprobado2 text, recibida boolean, registrado_por text, motivo text, comprobante text, aprobado1_id uuid)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
begin
  if not public.puede('compras') then raise exception 'No tienes acceso a compras'; end if;
  return query
  select c.id, c.numero, c.fecha, c.sucursal_id, s.nombre, pr.nombre, c.tipo,
         (select g.nombre || ' · ' || gc.nombre from public.gasto_conceptos gc join public.gasto_grupos g on g.id = gc.grupo_id where gc.id = c.concepto_id),
         c.detalle, c.monto_total, public.pagado_compra(c.id), c.fecha_pago_prevista, c.estado, c.necesita_dos,
         (select nombre from public.profiles where id = c.aprobado1), (select nombre from public.profiles where id = c.aprobado2),
         c.recibida, (select nombre from public.profiles where id = c.registrado_por), c.motivo, c.comprobante, c.aprobado1
    from public.compras c join public.sucursales s on s.id = c.sucursal_id join public.proveedores pr on pr.id = c.proveedor_id
   where suc is null or c.sucursal_id = suc
   order by c.numero desc;
end $$;

-- =====================================================================
-- 4. GASTOS FIJOS DEL MES (vencimiento y pagos)
-- =====================================================================
create or replace function public.gastos_fijos_mes(p_mes date)
returns table (id uuid, sucursal text, concepto text, detalle text, monto numeric, dia_pago int, vence date,
               pagado numeric, saldo numeric, estado text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare ini date := date_trunc('month', p_mes)::date; fin date := (date_trunc('month', p_mes) + interval '1 month - 1 day')::date;
begin
  if not public.es_socio() then raise exception 'Solo los socios ven los gastos fijos'; end if;
  return query
  select g.id, coalesce(s.nombre, 'General'), gr.nombre || ' · ' || gc.nombre, g.detalle, g.monto_mensual, g.dia_pago,
         least(ini + (g.dia_pago - 1), fin), x.pag, g.monto_mensual - x.pag,
         case when x.pag >= g.monto_mensual then 'pagado'
              when least(ini + (g.dia_pago - 1), fin) < public.hoy_bo() then 'vencido' else 'pendiente' end
    from public.gastos_fijos g
    left join public.sucursales s on s.id = g.sucursal_id
    join public.gasto_conceptos gc on gc.id = g.concepto_id join public.gasto_grupos gr on gr.id = gc.grupo_id
    cross join lateral (select public.pagado_gasto_fijo(g.id, ini) as pag) x
   where g.vigente_desde <= fin and (g.vigente_hasta is null or g.vigente_hasta >= ini)
   order by 7, 2, 3;
end $$;

-- Los pagos a proveedores y de gastos fijos que salen de un banco bajan su saldo,
-- y los pagos del programa lo suben
-- Gancho para la fase 6 (sueldos y adelantos pagados desde el banco); se crea vacío solo si no existe
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'movimientos_cuenta_extra6' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.movimientos_cuenta_extra6(p_cuenta uuid, p_desde date, p_hasta date)
      returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
      language sql stable as 'select null::date, null::timestamptz, null::text, null::text, 0::numeric, 0::numeric, null::uuid, false where false'$f$;
  end if;
end $$;

create or replace function public.movimientos_cuenta_extra(p_cuenta uuid, p_desde date, p_hasta date)
returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
language sql stable security definer set search_path = public as $$
  select pp.fecha, pp.creado, 'Pago del programa',
         'Programa · ' || (select count(*) from public.programa_cobros c where c.pago_id = pp.id) || ' orden(es)' || coalesce(' · ' || pp.referencia, ''),
         pp.monto, 0::numeric, pp.id, pp.anulado
    from public.programa_pagos pp where pp.cuenta_id = p_cuenta and pp.fecha between p_desde and p_hasta
  union all
  select e.fecha, e.creado, case e.tipo when 'compra' then 'Pago a proveedor' else 'Pago de gasto fijo' end,
         case e.tipo when 'compra' then (select 'Compra N° ' || c.numero || ' · ' || pr.nombre from public.compras c join public.proveedores pr on pr.id = c.proveedor_id where c.id = e.compra_id)
              else (select gc.nombre || ' · ' || to_char(e.mes, 'MM/YYYY') from public.gastos_fijos g join public.gasto_conceptos gc on gc.id = g.concepto_id where g.id = e.gasto_fijo_id) end
           || coalesce(' · ' || e.referencia, ''),
         0::numeric, e.monto, e.id, e.anulado
    from public.pagos_egresos e where e.origen = 'cuenta' and e.cuenta_id = p_cuenta and e.fecha between p_desde and p_hasta
  union all
  select * from public.movimientos_cuenta_extra6(p_cuenta, p_desde, p_hasta)
$$;

-- =====================================================================
-- 5. FLUJO DE CAJA DE LAS PRÓXIMAS SEMANAS (solo socios)
--    Saldo de hoy (bancos + efectivo de las cajas)
--    + cobros esperados del programa (fecha de envío + días que tarda en pagar)
--    + cobros a clientes estimados (promedio semanal de las últimas 4 semanas)
--    − gastos fijos por vencer − compras aprobadas por pagar
--    Lo atrasado (programa vencido, gastos o compras impagas) cae en la semana 1.
-- =====================================================================
create or replace function public.flujo_caja(p_semanas int default 4) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  hoy date := public.hoy_bo();
  fin date := hoy + 7 * greatest(p_semanas, 1) - 1;
  cfg public.configuracion;
  bancos numeric; efectivo numeric; clientes numeric;
  det jsonb := '[]'; sem jsonb := '[]'; i int; d date; h date;
begin
  if not public.es_socio() then raise exception 'Solo los socios ven el flujo de caja'; end if;
  select * into cfg from public.configuracion where id = 1;
  select coalesce(sum(public.saldo_cuenta(id, hoy)), 0) into bancos from public.cuentas where activa;
  select coalesce(sum(public.efectivo_esperado(id, hoy)), 0) into efectivo from public.sucursales where activa;
  select round(coalesce(sum(monto), 0) / 4, 2) into clientes from public.pagos where not anulado and fecha between hoy - 28 and hoy - 1;

  -- Detalle de entradas y salidas esperadas
  select coalesce(jsonb_agg(x order by x->>'fecha'), '[]') into det from (
    select jsonb_build_object('tipo','programa','concepto','Programa · orden N° ' || o.numero || coalesce(' · ' || v.placa, ''),
             'monto', c.monto, 'fecha', greatest(c.fecha_envio + cfg.dias_pago_programa, hoy),
             'atrasado', c.fecha_envio + cfg.dias_pago_programa < hoy, 'observado', c.estado = 'observado') x
      from public.programa_cobros c join public.ordenes o on o.id = c.orden_id left join public.vehiculos v on v.id = o.vehiculo_id
     where c.estado in ('enviado','observado') and c.fecha_envio + cfg.dias_pago_programa <= fin
    union all
    select jsonb_build_object('tipo','gasto_fijo','concepto', gc.nombre || coalesce(' · ' || g.detalle, '') || ' · ' || coalesce(s.nombre, 'General') || ' · ' || to_char(m.mes, 'MM/YYYY'),
             'monto', public.monto_gasto_mes(g.id, m.mes) - public.pagado_gasto_fijo(g.id, m.mes), 'fecha', greatest(m.vence, hoy), 'atrasado', m.vence < hoy)
      from public.gastos_fijos g
      join public.gasto_conceptos gc on gc.id = g.concepto_id
      left join public.sucursales s on s.id = g.sucursal_id
      cross join lateral (
        select mm::date as mes, least(mm::date + (g.dia_pago - 1), (mm + interval '1 month - 1 day')::date) as vence
          from generate_series(date_trunc('month', hoy) - interval '1 month', date_trunc('month', fin), interval '1 month') mm) m
     where g.vigente_desde <= m.vence and (g.vigente_hasta is null or g.vigente_hasta >= m.mes)
       and m.vence <= fin and public.monto_gasto_mes(g.id, m.mes) - public.pagado_gasto_fijo(g.id, m.mes) > 0
       and (m.vence >= hoy or m.mes >= date_trunc('month', hoy) - interval '1 month')
    union all
    select jsonb_build_object('tipo','compra','concepto','Compra N° ' || c.numero || ' · ' || pr.nombre || case when c.estado = 'por_aprobar' then ' (por aprobar)' else '' end,
             'monto', c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id), 'fecha', greatest(coalesce(c.fecha_pago_prevista, hoy), hoy),
             'atrasado', coalesce(c.fecha_pago_prevista, hoy) < hoy, 'por_aprobar', c.estado = 'por_aprobar')
      from public.compras c join public.proveedores pr on pr.id = c.proveedor_id
     where c.estado in ('aprobada','por_aprobar') and c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id) > 0
       and coalesce(c.fecha_pago_prevista, hoy) <= fin
  ) t;

  for i in 1..greatest(p_semanas, 1) loop
    d := hoy + 7 * (i - 1); h := d + 6;
    sem := sem || jsonb_build_object('n', i, 'desde', d, 'hasta', h,
      'programa',   (select coalesce(sum((e->>'monto')::numeric), 0) from jsonb_array_elements(det) e where e->>'tipo' = 'programa'   and (e->>'fecha')::date between d and h),
      'gastos_fijos', (select coalesce(sum((e->>'monto')::numeric), 0) from jsonb_array_elements(det) e where e->>'tipo' = 'gasto_fijo' and (e->>'fecha')::date between d and h),
      'compras',    (select coalesce(sum((e->>'monto')::numeric), 0) from jsonb_array_elements(det) e where e->>'tipo' = 'compra'     and (e->>'fecha')::date between d and h));
  end loop;

  return jsonb_build_object('hoy', hoy, 'fondo_minimo', cfg.fondo_minimo, 'dias_pago_programa', cfg.dias_pago_programa,
    'bancos', bancos, 'efectivo', efectivo, 'saldo_inicial', bancos + efectivo, 'clientes_semana', clientes,
    'semanas', sem, 'detalle', det);
end $$;

-- =====================================================================
-- 6. AUDITORÍA Y PERMISOS
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['programa_cobros','programa_pagos','proveedores','compras','compra_items','pagos_egresos'] loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

alter table public.programa_cobros enable row level security;
alter table public.programa_pagos  enable row level security;
alter table public.proveedores     enable row level security;
alter table public.compras         enable row level security;
alter table public.compra_items    enable row level security;
alter table public.pagos_egresos   enable row level security;

-- Programa: se lee con el módulo; los cambios van por las funciones de arriba
drop policy if exists pc_leer on public.programa_cobros;
create policy pc_leer on public.programa_cobros for select to authenticated
  using (public.puede('programa') and (public.es_socio() or sucursal_id = public.mi_sucursal()));
drop policy if exists pp_leer on public.programa_pagos;
create policy pp_leer on public.programa_pagos for select to authenticated using (public.es_socio());

-- Proveedores: los ve y crea quien tiene Compras
drop policy if exists prov_leer on public.proveedores;
create policy prov_leer on public.proveedores for select to authenticated using (public.puede('compras'));
drop policy if exists prov_crear on public.proveedores;
create policy prov_crear on public.proveedores for insert to authenticated with check (public.puede('compras','editar'));
drop policy if exists prov_editar on public.proveedores;
create policy prov_editar on public.proveedores for update to authenticated using (public.puede('compras','editar')) with check (public.puede('compras','editar'));

-- Compras: se leen con el módulo (su sucursal); se crean y cambian con las funciones
drop policy if exists com_leer on public.compras;
create policy com_leer on public.compras for select to authenticated
  using (public.puede('compras') and (public.es_socio() or sucursal_id = public.mi_sucursal()));
drop policy if exists comi_leer on public.compra_items;
create policy comi_leer on public.compra_items for select to authenticated
  using (exists (select 1 from public.compras c where c.id = compra_id and public.puede('compras') and (public.es_socio() or c.sucursal_id = public.mi_sucursal())));

-- Pagos a proveedores y de gastos fijos: solo socios
drop policy if exists pe_leer on public.pagos_egresos;
create policy pe_leer on public.pagos_egresos for select to authenticated using (public.es_socio());
drop policy if exists pe_crear on public.pagos_egresos;
create policy pe_crear on public.pagos_egresos for insert to authenticated with check (public.es_socio());
drop policy if exists pe_anular on public.pagos_egresos;
create policy pe_anular on public.pagos_egresos for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- =====================================================================
-- 7. SUCURSAL NUEVA: se le crea sola su cuenta QR
-- =====================================================================
create or replace function public.trg_sucursal_cuenta_qr() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.cuentas where sucursal_id = new.id and tipo = 'qr_sucursal') then
    insert into public.cuentas (nombre, tipo, sucursal_id) values ('QR ' || new.nombre, 'qr_sucursal', new.id);
  end if;
  return new;
end $$;
drop trigger if exists trg_sucursal_cuenta_qr on public.sucursales;
create trigger trg_sucursal_cuenta_qr after insert on public.sucursales
  for each row execute function public.trg_sucursal_cuenta_qr();

-- Fin de la fase 4
