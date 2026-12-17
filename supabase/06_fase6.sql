-- =====================================================================
--  APP DE CONTROL GASBOL S.R.L. — FASE 6: GESTIÓN
--  Pegar COMPLETO en Supabase → SQL Editor → Run (después de las fases 1 a 5).
--  Se puede volver a ejecutar sin perder datos.
--  Crea: personal con hoja de funciones, adelantos de sueldo, liquidación
--  de fin de mes, metas mensuales por sucursal, alertas, resumen para la
--  reunión mensual de socios y datos para los reportes.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Las cuentas del banco también suman los sueldos y adelantos pagados
-- ---------------------------------------------------------------------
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
-- 1. PERSONAL
-- =====================================================================
create table if not exists public.personal (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null,
  puesto         text not null,
  sucursal_id    uuid references public.sucursales(id),
  usuario_id     uuid references auth.users(id),          -- si también entra a la app
  telefono       text,
  fecha_ingreso  date,
  sueldo         numeric(12,2) not null default 0 check (sueldo >= 0),
  funciones      text,                                     -- hoja de funciones
  activo         boolean not null default true,
  creado         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. ADELANTOS DE SUELDO
--    Si salen de la caja (efectivo o QR de la sucursal), se registran
--    también como pago en la caja del día, con la foto del recibo firmado.
--    Si salen de una cuenta del banco, bajan el saldo de esa cuenta.
-- ---------------------------------------------------------------------
create table if not exists public.adelantos (
  id                 uuid primary key default gen_random_uuid(),
  personal_id        uuid not null references public.personal(id),
  fecha              date not null default public.hoy_bo(),
  mes                date not null,                         -- mes en que se descuenta
  monto              numeric(12,2) not null check (monto > 0),
  origen             text not null check (origen in ('efectivo','qr','cuenta')),
  cuenta_id          uuid references public.cuentas(id),
  caja_movimiento_id uuid references public.caja_movimientos(id),
  comprobante        text,
  nota               text,
  usuario            uuid default auth.uid() references auth.users(id),
  creado             timestamptz not null default now(),
  anulado            boolean not null default false,
  motivo_anulacion   text
);

-- Adelantos que cuentan (no anulados, ni anulados desde la caja)
create or replace function public.adelantos_del_mes(p_personal uuid, p_mes date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(a.monto), 0) from public.adelantos a
    left join public.caja_movimientos m on m.id = a.caja_movimiento_id
   where a.personal_id = p_personal and a.mes = date_trunc('month', p_mes)::date
     and not a.anulado and (m.id is null or not m.anulado)
$$;

-- p = {personal_id, monto, origen, cuenta_id, comprobante, nota, mes}
create or replace function public.registrar_adelanto(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  pe public.personal; aid uuid; mid uuid; m date; mon numeric := (p->>'monto')::numeric; org text := p->>'origen';
  usado numeric; liq text;
begin
  if not public.puede('personal','editar') then raise exception 'No tienes permiso para registrar adelantos'; end if;
  select * into pe from public.personal where id = (p->>'personal_id')::uuid;
  if pe.id is null or not pe.activo then raise exception 'Elige una persona activa'; end if;
  if not public.es_socio() and pe.sucursal_id is distinct from public.mi_sucursal() then raise exception 'Esa persona es de otra sucursal'; end if;
  if coalesce(mon, 0) <= 0 then raise exception 'El monto debe ser mayor a 0'; end if;
  m := date_trunc('month', coalesce(nullif(p->>'mes','')::date, public.hoy_bo()))::date;
  select estado into liq from public.liquidaciones where personal_id = pe.id and mes = m;
  if liq = 'pagada' then raise exception 'El sueldo de ese mes ya se pagó: el adelanto va al mes siguiente'; end if;
  usado := public.adelantos_del_mes(pe.id, m);
  if pe.sueldo > 0 and usado + mon > pe.sueldo then
    raise exception 'Con este adelanto, los adelantos del mes (Bs %) pasarían el sueldo (Bs %)', usado + mon, pe.sueldo;
  end if;

  if org in ('efectivo','qr') then
    if coalesce(p->>'comprobante','') = '' then raise exception 'Sube la foto del recibo firmado por la persona'; end if;
    if pe.sucursal_id is null then raise exception 'La persona no tiene sucursal: el adelanto no puede salir de una caja'; end if;
    insert into public.caja_movimientos (sucursal_id, tipo, monto, concepto, concepto_id, comprobante)
    values (pe.sucursal_id, case org when 'efectivo' then 'pago_efectivo' else 'pago_qr' end, mon,
            'Adelanto · ' || pe.nombre,
            (select c.id from public.gasto_conceptos c join public.gasto_grupos g on g.id = c.grupo_id
              where g.nombre = 'Personal' and c.nombre = 'Adelanto de sueldo' limit 1),
            p->>'comprobante')
    returning id into mid;
  elsif org = 'cuenta' then
    if not public.es_socio() then raise exception 'Solo un socio registra adelantos desde una cuenta del banco'; end if;
    if (p->>'cuenta_id') is null or not exists (select 1 from public.cuentas where id = (p->>'cuenta_id')::uuid and activa) then
      raise exception 'Elige la cuenta del banco';
    end if;
  else
    raise exception 'Elige de dónde sale el dinero';
  end if;

  insert into public.adelantos (personal_id, mes, monto, origen, cuenta_id, caja_movimiento_id, comprobante, nota)
  values (pe.id, m, mon, org, case when org = 'cuenta' then (p->>'cuenta_id')::uuid end, mid,
          nullif(p->>'comprobante',''), nullif(btrim(p->>'nota'),''))
  returning id into aid;
  return aid;
end $$;

create or replace function public.anular_adelanto(p_adelanto uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.adelantos;
begin
  if not public.es_socio() then raise exception 'Solo un socio anula adelantos'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  select * into a from public.adelantos where id = p_adelanto for update;
  if a.id is null or a.anulado then raise exception 'Adelanto no encontrado'; end if;
  if exists (select 1 from public.liquidaciones where personal_id = a.personal_id and mes = a.mes and estado = 'pagada') then
    raise exception 'El sueldo de ese mes ya se pagó';
  end if;
  if a.caja_movimiento_id is not null then
    update public.caja_movimientos set anulado = true, motivo_anulacion = 'Adelanto anulado: ' || p_motivo
     where id = a.caja_movimiento_id and not anulado;
  end if;
  update public.adelantos set anulado = true, motivo_anulacion = p_motivo where id = a.id;
end $$;

-- ---------------------------------------------------------------------
-- 3. LIQUIDACIÓN DE FIN DE MES (solo socios)
--    A pagar = sueldo + bonos − descuentos − adelantos del mes
-- ---------------------------------------------------------------------
create table if not exists public.liquidaciones (
  id           uuid primary key default gen_random_uuid(),
  personal_id  uuid not null references public.personal(id),
  mes          date not null,
  sueldo       numeric(12,2) not null default 0,
  adelantos    numeric(12,2) not null default 0,
  bonos        numeric(12,2) not null default 0 check (bonos >= 0),
  descuentos   numeric(12,2) not null default 0 check (descuentos >= 0),
  a_pagar      numeric(12,2) not null default 0,
  nota         text,
  estado       text not null default 'borrador' check (estado in ('borrador','pagada')),
  fecha_pago   date,
  origen       text check (origen in ('cuenta','marcar')),
  cuenta_id    uuid references public.cuentas(id),
  referencia   text,
  pagado_por   uuid references auth.users(id),
  creado       timestamptz not null default now(),
  unique (personal_id, mes)
);

create or replace function public.liquidacion_mes(p_mes date, p_sucursal uuid default null)
returns table (personal_id uuid, nombre text, puesto text, sucursal text, sueldo numeric, adelantos numeric, bonos numeric,
               descuentos numeric, a_pagar numeric, nota text, estado text, fecha_pago date, origen text, cuenta text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m date := date_trunc('month', p_mes)::date;
begin
  if not public.es_socio() then raise exception 'Solo los socios ven la liquidación de sueldos'; end if;
  return query
  select pe.id, pe.nombre, pe.puesto, coalesce(s.nombre, '—'),
         coalesce(l.sueldo, pe.sueldo),
         case when l.estado = 'pagada' then l.adelantos else public.adelantos_del_mes(pe.id, m) end,
         coalesce(l.bonos, 0), coalesce(l.descuentos, 0),
         case when l.estado = 'pagada' then l.a_pagar
              else coalesce(l.sueldo, pe.sueldo) + coalesce(l.bonos, 0) - coalesce(l.descuentos, 0) - public.adelantos_del_mes(pe.id, m) end,
         l.nota, coalesce(l.estado, 'borrador'), l.fecha_pago, l.origen, c.nombre
    from public.personal pe
    left join public.sucursales s on s.id = pe.sucursal_id
    left join public.liquidaciones l on l.personal_id = pe.id and l.mes = m
    left join public.cuentas c on c.id = l.cuenta_id
   where (pe.activo or l.id is not null) and (p_sucursal is null or pe.sucursal_id = p_sucursal)
     and (pe.fecha_ingreso is null or pe.fecha_ingreso <= (m + interval '1 month - 1 day')::date)
   order by s.nombre nulls first, pe.nombre;
end $$;

create or replace function public.guardar_liquidacion(p_personal uuid, p_mes date, p_bonos numeric, p_descuentos numeric, p_nota text) returns void
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_mes)::date; pe public.personal;
begin
  if not public.es_socio() then raise exception 'Solo un socio prepara la liquidación'; end if;
  select * into pe from public.personal where id = p_personal;
  if exists (select 1 from public.liquidaciones where personal_id = p_personal and mes = m and estado = 'pagada') then
    raise exception 'Ese sueldo ya se pagó';
  end if;
  insert into public.liquidaciones (personal_id, mes, sueldo, bonos, descuentos, nota)
  values (p_personal, m, pe.sueldo, coalesce(p_bonos, 0), coalesce(p_descuentos, 0), nullif(btrim(p_nota),''))
  on conflict (personal_id, mes) do update set sueldo = excluded.sueldo, bonos = excluded.bonos, descuentos = excluded.descuentos, nota = excluded.nota;
end $$;

-- Pagar (origen 'cuenta' baja el saldo de esa cuenta; 'marcar' = ya se pagó por otro lado)
create or replace function public.pagar_liquidacion(p_personal uuid, p_mes date, p_origen text, p_cuenta uuid, p_fecha date, p_referencia text) returns numeric
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_mes)::date; pe public.personal; l public.liquidaciones; ad numeric; tot numeric;
begin
  if not public.es_socio() then raise exception 'Solo un socio registra el pago de sueldos'; end if;
  select * into pe from public.personal where id = p_personal;
  insert into public.liquidaciones (personal_id, mes, sueldo) values (p_personal, m, pe.sueldo) on conflict (personal_id, mes) do nothing;
  select * into l from public.liquidaciones where personal_id = p_personal and mes = m for update;
  if l.estado = 'pagada' then raise exception 'Ese sueldo ya se pagó'; end if;
  if p_origen = 'cuenta' and (p_cuenta is null or not exists (select 1 from public.cuentas where id = p_cuenta and activa)) then
    raise exception 'Elige la cuenta del banco';
  end if;
  if p_origen not in ('cuenta','marcar') then raise exception 'Elige de dónde sale el pago'; end if;
  if coalesce(p_fecha, public.hoy_bo()) > public.hoy_bo() then raise exception 'La fecha del pago no puede ser futura'; end if;
  ad := public.adelantos_del_mes(p_personal, m);
  tot := l.sueldo + l.bonos - l.descuentos - ad;
  if tot < 0 then raise exception 'Los adelantos y descuentos pasan el sueldo: revisa la liquidación'; end if;
  update public.liquidaciones set adelantos = ad, a_pagar = tot, estado = 'pagada', fecha_pago = coalesce(p_fecha, public.hoy_bo()),
    origen = p_origen, cuenta_id = case when p_origen = 'cuenta' then p_cuenta end, referencia = nullif(btrim(p_referencia),''), pagado_por = auth.uid()
   where id = l.id;
  return tot;
end $$;

create or replace function public.anular_pago_liquidacion(p_personal uuid, p_mes date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo un socio puede hacer esto'; end if;
  update public.liquidaciones set estado = 'borrador', fecha_pago = null, origen = null, cuenta_id = null, referencia = null, pagado_por = null, a_pagar = 0
   where personal_id = p_personal and mes = date_trunc('month', p_mes)::date and estado = 'pagada';
  if not found then raise exception 'Ese sueldo no está pagado'; end if;
end $$;

-- Gancho para el módulo de finanzas (devoluciones con dinero del banco); se crea vacío solo si no existe
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'movimientos_cuenta_extra7' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.movimientos_cuenta_extra7(p_cuenta uuid, p_desde date, p_hasta date)
      returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
      language sql stable as 'select null::date, null::timestamptz, null::text, null::text, 0::numeric, 0::numeric, null::uuid, false where false'$f$;
  end if;
end $$;

-- Sueldos y adelantos pagados desde una cuenta del banco
create or replace function public.movimientos_cuenta_extra6(p_cuenta uuid, p_desde date, p_hasta date)
returns table (fecha date, creado timestamptz, tipo text, detalle text, entrada numeric, salida numeric, ref_id uuid, anulado boolean)
language sql stable security definer set search_path = public as $$
  select a.fecha, a.creado, 'Adelanto de sueldo', pe.nombre || coalesce(' · ' || a.nota, ''), 0::numeric, a.monto, a.id, a.anulado
    from public.adelantos a join public.personal pe on pe.id = a.personal_id
   where a.origen = 'cuenta' and a.cuenta_id = p_cuenta and a.fecha between p_desde and p_hasta
  union all
  select l.fecha_pago, l.creado, 'Pago de sueldo', pe.nombre || ' · ' || to_char(l.mes, 'MM/YYYY') || coalesce(' · ' || l.referencia, ''), 0::numeric, l.a_pagar, l.id, false
    from public.liquidaciones l join public.personal pe on pe.id = l.personal_id
   where l.estado = 'pagada' and l.origen = 'cuenta' and l.cuenta_id = p_cuenta and l.fecha_pago between p_desde and p_hasta and l.a_pagar > 0
  union all
  select * from public.movimientos_cuenta_extra7(p_cuenta, p_desde, p_hasta)
$$;

-- =====================================================================
-- 4. METAS MENSUALES POR SUCURSAL
-- =====================================================================
create table if not exists public.metas (
  id                uuid primary key default gen_random_uuid(),
  sucursal_id       uuid not null references public.sucursales(id),
  mes               date not null,
  mantenimientos    int not null default 0 check (mantenimientos >= 0),
  conversiones      int not null default 0 check (conversiones >= 0),
  recalificaciones  int not null default 0 check (recalificaciones >= 0),
  ventas_bs         numeric(12,2) not null default 0 check (ventas_bs >= 0),
  unique (sucursal_id, mes)
);

create or replace function public.orden_tiene(p_orden uuid, p_actualiza text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.orden_servicios os join public.servicios s on s.id = os.servicio_id
                  where os.orden_id = p_orden and not os.anulado and s.actualiza = p_actualiza)
$$;

create or replace function public.avance_metas(p_mes date default null)
returns table (sucursal_id uuid, sucursal text, mes date, meta_mant int, meta_conv int, meta_recal int, meta_ventas numeric,
               mant int, conv int, recal int, ventas numeric, dias_mes int, dias_pasados int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  m date := date_trunc('month', coalesce(p_mes, public.hoy_bo()))::date;
  fin date := (date_trunc('month', coalesce(p_mes, public.hoy_bo())) + interval '1 month - 1 day')::date;
begin
  if not (public.puede('metas') or public.es_socio()) then raise exception 'No tienes acceso a metas'; end if;
  return query
  select s.id, s.nombre, m, coalesce(mt.mantenimientos, 0), coalesce(mt.conversiones, 0), coalesce(mt.recalificaciones, 0), coalesce(mt.ventas_bs, 0),
         r.mant, r.conv, r.recal, r.ventas,
         extract(day from fin)::int,
         greatest(0, least(public.hoy_bo(), fin) - m + 1)::int
    from public.sucursales s
    left join public.metas mt on mt.sucursal_id = s.id and mt.mes = m
    cross join lateral (
      select count(*) filter (where o.tipo = 'taller' and public.orden_tiene(o.id, 'mantenimiento'))::int as mant,
             count(*) filter (where o.tipo = 'taller' and public.orden_tiene(o.id, 'conversion'))::int as conv,
             count(*) filter (where o.tipo = 'taller' and public.orden_tiene(o.id, 'recalificacion'))::int as recal,
             coalesce(sum(o.precio), 0) as ventas
        from public.ordenes_terminadas(s.id, m, fin) o) r
   where s.activa and public.puede_sucursal(s.id)
   order by s.nombre;
end $$;

-- =====================================================================
-- 5. ALERTAS
--    Se calculan al momento para cada usuario; "marcar como atendida"
--    la oculta para esa persona.
-- =====================================================================
create table if not exists public.alertas_atendidas (
  clave    text not null,
  usuario  uuid not null default auth.uid() references auth.users(id),
  creado   timestamptz not null default now(),
  primary key (clave, usuario)
);

-- ¿El usuario es el socio que responde por esa sucursal? (si no tiene responsable, todos los socios)
create or replace function public.socio_de(p_sucursal uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_socio() and coalesce((select socio_responsable from public.sucursales where id = p_sucursal), auth.uid()) = auth.uid()
$$;

create or replace function public.mis_alertas()
returns table (clave text, tipo text, nivel text, titulo text, detalle text, enlace text, sucursal text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  hoy date := public.hoy_bo();
  ahora time := (now() at time zone 'America/La_Paz')::time;
  cfg public.configuracion;
  socio boolean := public.es_socio();
  principal boolean := coalesce((select es_principal from public.profiles where id = auth.uid()), false) and public.es_socio();
  s record; r record; f jsonb; saldo numeric; minimo numeric; sem int; n int; tot numeric; pe jsonb; ult date;
begin
  select * into cfg from public.configuracion where id = 1;
  create temp table if not exists _al (clave text, tipo text, nivel text, titulo text, detalle text, enlace text, sucursal text) on commit drop;
  delete from _al;

  for s in select * from public.sucursales where activa loop
    -- Cierre pendiente: pasada la hora de cierre, hubo movimiento y no hay cierre firmado
    if public.socio_de(s.id) and ahora >= cfg.hora_cierre
       and not exists (select 1 from public.cierres_caja c where c.sucursal_id = s.id and c.fecha = hoy and c.estado in ('pendiente_socio','cerrado'))
       and (exists (select 1 from public.pagos p where p.sucursal_id = s.id and p.fecha = hoy and not p.anulado)
            or exists (select 1 from public.caja_movimientos m where m.sucursal_id = s.id and m.fecha = hoy and not m.anulado)) then
      insert into _al values ('cierre:' || s.id || ':' || hoy, 'cierre', 'alta', 'Cierre de caja pendiente',
        'Pasó la hora de cierre (' || to_char(cfg.hora_cierre, 'HH24:MI') || ') y la caja de hoy no está cerrada', '/caja?p=cierre', s.nombre);
    end if;
    -- Cierres firmados por la secretaria que esperan al socio
    if public.socio_de(s.id) then
      for r in select * from public.cierres_caja c where c.sucursal_id = s.id and c.estado = 'pendiente_socio' loop
        insert into _al values ('firma:' || r.id, 'cierre', 'media', 'Cierre esperando tu firma',
          'Cierre del ' || to_char(r.fecha, 'DD/MM/YYYY'), '/caja?p=cierre', s.nombre);
      end loop;
    end if;
    -- Stock bajo
    if public.socio_de(s.id) then
      select count(*) into n from public.stock st join public.productos p on p.id = st.producto_id
       where st.sucursal_id = s.id and p.activo and st.minimo > 0 and st.cantidad < st.minimo;
      if n > 0 then
        insert into _al values ('stock:' || s.id || ':' || hoy, 'stock', 'media', 'Stock bajo',
          n || ' producto(s) por debajo del stock mínimo', '/inventario', s.nombre);
      end if;
    end if;
    -- Debajo del punto de equilibrio (último día trabajado)
    if public.socio_de(s.id) then
      select max(c.fecha) into ult from public.cierres_caja c where c.sucursal_id = s.id and c.fecha < hoy;
      if ult is not null then
        pe := public.punto_equilibrio(s.id, ult);
        if (pe->>'gasto_dia')::numeric > 0 and (pe->>'minimo_mantenimientos') is not null
           and (pe->>'mant_hoy')::int < (pe->>'minimo_mantenimientos')::int then
          insert into _al values ('pe:' || s.id || ':' || ult, 'equilibrio', 'media', 'Día debajo del punto de equilibrio',
            'El ' || to_char(ult, 'DD/MM') || ' se hicieron ' || (pe->>'mant_hoy') || ' mantenimiento(s); el mínimo era ' || (pe->>'minimo_mantenimientos'),
            '/costos', s.nombre);
        end if;
      end if;
    end if;
    -- Clientes por avisar (secretaria de la sucursal)
    if not socio and public.puede('seguimiento','editar') and s.id = public.mi_sucursal() then
      select count(*) into n from public.por_avisar(null);
      if n > 0 then
        insert into _al values ('avisar:' || s.id || ':' || hoy, 'avisar', 'media', 'Clientes por avisar',
          n || ' cliente(s) para avisar hoy por WhatsApp', '/seguimiento', s.nombre);
      end if;
    end if;
    -- Traspasos por recibir
    if (socio or s.id = public.mi_sucursal()) and public.puede('inventario','editar') then
      select count(*) into n from public.traspasos t where t.destino_id = s.id and t.estado = 'enviado';
      if n > 0 then
        insert into _al values ('traspaso:' || s.id || ':' || hoy, 'inventario', 'baja', 'Traspaso por recibir',
          n || ' traspaso(s) en camino a esta sucursal', '/inventario?p=traspasos', s.nombre);
      end if;
    end if;
  end loop;

  if socio then
    -- Diferencias de caja (últimos 7 días)
    for r in select c.*, su.nombre as suc from public.cierres_caja c join public.sucursales su on su.id = c.sucursal_id
              where c.fecha >= hoy - 7 and (c.diferencia <> 0 or coalesce(c.qr_diferencia, 0) <> 0) loop
      insert into _al values ('difcaja:' || r.id, 'caja', 'alta', 'Diferencia de caja',
        to_char(r.fecha, 'DD/MM') || ': efectivo Bs ' || r.diferencia || coalesce(' · QR Bs ' || nullif(r.qr_diferencia, 0), '') || coalesce(' · ' || r.explicacion, ''),
        '/caja?p=cierre', r.suc);
    end loop;
    -- Compras por aprobar
    for r in select c.id, c.numero, c.monto_total, pr.nombre as prov, su.nombre as suc from public.compras c
               join public.proveedores pr on pr.id = c.proveedor_id join public.sucursales su on su.id = c.sucursal_id
              where c.estado = 'por_aprobar' and c.aprobado1 is distinct from auth.uid() loop
      insert into _al values ('compra:' || r.id, 'compra', 'alta', 'Compra por aprobar',
        'Compra N° ' || r.numero || ' · ' || r.prov || ' · Bs ' || r.monto_total, '/compras', r.suc);
    end loop;
    -- Ajustes de inventario por aprobar
    select count(*) into n from public.ajustes_inventario where estado = 'por_aprobar';
    if n > 0 then
      insert into _al values ('ajustes:' || hoy, 'inventario', 'media', 'Ajustes de inventario por aprobar', n || ' ajuste(s) esperando', '/inventario?p=ajustes', null);
    end if;
    -- Conteo del mes que te toca (desde el día 20)
    if extract(day from hoy) >= 20 then
      for r in select c.id, su.nombre from public.conteos c join public.sucursales su on su.id = c.sucursal_id
                where c.mes = date_trunc('month', hoy)::date and c.asignado_a = auth.uid() and c.estado <> 'cerrado' loop
        insert into _al values ('conteo:' || r.id || ':' || hoy, 'inventario', 'media', 'Te toca el conteo del mes', 'Conteo físico de ' || r.nombre, '/inventario?p=conteo', r.nombre);
      end loop;
    end if;
  end if;

  if principal then
    -- Semana corta de dinero
    f := public.flujo_caja(4);
    saldo := (f->>'saldo_inicial')::numeric; minimo := null;
    for r in select value as w from jsonb_array_elements(f->'semanas') loop
      saldo := saldo + (r.w->>'programa')::numeric + (f->>'clientes_semana')::numeric - (r.w->>'gastos_fijos')::numeric - (r.w->>'compras')::numeric;
      if minimo is null or saldo < minimo then minimo := saldo; sem := (r.w->>'n')::int; end if;
    end loop;
    if minimo < (f->>'fondo_minimo')::numeric then
      insert into _al values ('flujo:' || to_char(hoy, 'IYYY-IW'), 'dinero', 'alta', 'Semana corta de dinero',
        'En la semana ' || sem || ' el saldo proyectado baja a Bs ' || round(minimo, 2) || ' (fondo mínimo Bs ' || (f->>'fondo_minimo') || ')', '/flujo', null);
    end if;
    -- Programa atrasado
    select count(*), coalesce(sum(monto), 0) into n, tot from public.programa_cobros where estado in ('enviado','observado') and hoy - fecha_envio > 30;
    if n > 0 then
      insert into _al values ('prog30:' || hoy, 'programa', 'alta', 'Programa atrasado',
        n || ' orden(es) con más de 30 días sin pago (Bs ' || tot || ')', '/programa', null);
    end if;
  end if;

  return query select a.* from _al a
   where not exists (select 1 from public.alertas_atendidas x where x.clave = a.clave and x.usuario = auth.uid())
   order by case a.nivel when 'alta' then 0 when 'media' then 1 else 2 end, a.titulo;
end $$;

create or replace function public.atender_alerta(p_clave text) returns void
language sql security definer set search_path = public as $$
  insert into public.alertas_atendidas (clave, usuario) values (p_clave, auth.uid()) on conflict do nothing
$$;

-- =====================================================================
-- 6. REPORTES
-- =====================================================================
-- Todos los gastos del período (caja chica, pagos de caja, pagos a proveedores y de gastos fijos, sueldos y adelantos)
create or replace function public.gastos_del_periodo(p_desde date, p_hasta date, p_sucursal uuid default null)
returns table (fecha date, sucursal text, origen text, grupo text, concepto text, detalle text, monto numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.es_socio() then raise exception 'Solo los socios ven este reporte'; end if;
  return query
  select m.fecha, s.nombre,
         case m.tipo when 'gasto_caja_chica' then 'Caja chica' when 'pago_efectivo' then 'Pago en efectivo' else 'Pago por QR' end,
         g.nombre, c.nombre, m.concepto, m.monto
    from public.caja_movimientos m join public.sucursales s on s.id = m.sucursal_id
    left join public.gasto_conceptos c on c.id = m.concepto_id left join public.gasto_grupos g on g.id = c.grupo_id
   where m.tipo in ('gasto_caja_chica','pago_efectivo','pago_qr') and not m.anulado and m.fecha between p_desde and p_hasta
     and (p_sucursal is null or m.sucursal_id = p_sucursal)
  union all
  select e.fecha, s.nombre, 'Pago a proveedor (banco)', coalesce(g.nombre, 'Compras de inventario'), coalesce(c.nombre, 'Mercadería'),
         'Compra N° ' || co.numero || ' · ' || pr.nombre, e.monto
    from public.pagos_egresos e join public.compras co on co.id = e.compra_id join public.proveedores pr on pr.id = co.proveedor_id
    join public.sucursales s on s.id = co.sucursal_id
    left join public.gasto_conceptos c on c.id = co.concepto_id left join public.gasto_grupos g on g.id = c.grupo_id
   where e.tipo = 'compra' and e.origen = 'cuenta' and not e.anulado and e.fecha between p_desde and p_hasta
     and (p_sucursal is null or co.sucursal_id = p_sucursal)
  union all
  select e.fecha, coalesce(s.nombre, 'General'), 'Gasto fijo (banco)', g.nombre, c.nombre, coalesce(gf.detalle, '') || ' · ' || to_char(e.mes, 'MM/YYYY'), e.monto
    from public.pagos_egresos e join public.gastos_fijos gf on gf.id = e.gasto_fijo_id
    left join public.sucursales s on s.id = gf.sucursal_id
    join public.gasto_conceptos c on c.id = gf.concepto_id join public.gasto_grupos g on g.id = c.grupo_id
   where e.tipo = 'gasto_fijo' and e.origen = 'cuenta' and not e.anulado and e.fecha between p_desde and p_hasta
     and (p_sucursal is null or gf.sucursal_id = p_sucursal or gf.sucursal_id is null)
  union all
  select l.fecha_pago, coalesce(s.nombre, 'General'), 'Sueldo (banco)', 'Personal', 'Sueldos', pe.nombre || ' · ' || to_char(l.mes, 'MM/YYYY'), l.a_pagar
    from public.liquidaciones l join public.personal pe on pe.id = l.personal_id left join public.sucursales s on s.id = pe.sucursal_id
   where l.estado = 'pagada' and l.origen = 'cuenta' and l.a_pagar > 0 and l.fecha_pago between p_desde and p_hasta
     and (p_sucursal is null or pe.sucursal_id = p_sucursal)
  union all
  select a.fecha, coalesce(s.nombre, 'General'), 'Adelanto (banco)', 'Personal', 'Adelanto de sueldo', pe.nombre, a.monto
    from public.adelantos a join public.personal pe on pe.id = a.personal_id left join public.sucursales s on s.id = pe.sucursal_id
   where a.origen = 'cuenta' and not a.anulado and a.fecha between p_desde and p_hasta
     and (p_sucursal is null or pe.sucursal_id = p_sucursal)
  order by 1, 2;
end $$;

-- Resumen para la reunión mensual de socios
create or replace function public.resumen_reunion(p_mes date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m date := date_trunc('month', p_mes)::date;
  fin date := least((date_trunc('month', p_mes) + interval '1 month - 1 day')::date, public.hoy_bo());
  s record; d date; pe jsonb; trabajados int; cubiertos int; sucs jsonb := '[]'; r jsonb;
begin
  if not public.es_socio() then raise exception 'Solo los socios ven el resumen de la reunión'; end if;
  for s in select * from public.sucursales where activa order by nombre loop
    trabajados := 0; cubiertos := 0;
    d := m;
    while d <= fin loop
      pe := public.punto_equilibrio(s.id, d);
      if (pe->>'ordenes_hoy')::int > 0 then
        trabajados := trabajados + 1;
        if (pe->>'cubre_hoy')::boolean then cubiertos := cubiertos + 1; end if;
      end if;
      d := d + 1;
    end loop;
    pe := public.punto_equilibrio(s.id, fin);
    sucs := sucs || jsonb_build_object(
      'sucursal', s.nombre,
      'ventas', pe->'ventas_mes', 'ganancia', pe->'ganancia_mes', 'gasto_fijo', pe->'gasto_mes', 'resultado', pe->'resultado_mes',
      'mantenimientos', pe->'mant_mes', 'minimo_diario', pe->'minimo_mantenimientos',
      'dias_trabajados', trabajados, 'dias_cubiertos', cubiertos,
      'meta_ventas', coalesce((select ventas_bs from public.metas where sucursal_id = s.id and mes = m), 0),
      'meta_mant', coalesce((select mantenimientos from public.metas where sucursal_id = s.id and mes = m), 0),
      'dif_caja', coalesce((select sum(diferencia) from public.cierres_caja where sucursal_id = s.id and fecha between m and fin), 0),
      'cierres_con_dif', (select count(*) from public.cierres_caja where sucursal_id = s.id and fecha between m and fin and diferencia <> 0),
      'faltante_inventario', (select faltante_bs from public.conteos where sucursal_id = s.id and estado = 'cerrado' order by mes desc limit 1),
      'avisos', public.resumen_avisos(s.id, m, fin));
  end loop;
  r := jsonb_build_object('mes', m, 'hasta', fin, 'sucursales', sucs,
    'programa', public.resumen_programa(null),
    'servicios', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.ganancia_por_servicio(null, m, fin) x),
    'flujo', public.flujo_caja(4),
    'gastos', (select coalesce(jsonb_agg(jsonb_build_object('grupo', g.grupo, 'monto', g.monto) order by g.monto desc), '[]')
                 from (select coalesce(grupo, 'Sin clasificar') as grupo, sum(monto) as monto from public.gastos_del_periodo(m, fin, null) group by 1) g));
  return r;
end $$;

-- =====================================================================
-- 7. AUDITORÍA Y PERMISOS
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['personal','adelantos','liquidaciones','metas'] loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

alter table public.personal          enable row level security;
alter table public.adelantos         enable row level security;
alter table public.liquidaciones     enable row level security;
alter table public.metas             enable row level security;
alter table public.alertas_atendidas enable row level security;

-- Personal: lo ve quien tiene el módulo (su sucursal); lo crean y cambian los socios
drop policy if exists per_leer on public.personal;
create policy per_leer on public.personal for select to authenticated using (public.puede('personal') and public.puede_sucursal(sucursal_id));
drop policy if exists per_crear on public.personal;
create policy per_crear on public.personal for insert to authenticated with check (public.es_socio());
drop policy if exists per_editar on public.personal;
create policy per_editar on public.personal for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Adelantos: los ve quien tiene el módulo; se registran y anulan con las funciones
drop policy if exists ade_leer on public.adelantos;
create policy ade_leer on public.adelantos for select to authenticated
  using (exists (select 1 from public.personal pe where pe.id = personal_id and public.puede('personal') and public.puede_sucursal(pe.sucursal_id)));

-- Liquidaciones: solo socios (se cambian con las funciones)
drop policy if exists liq_leer on public.liquidaciones;
create policy liq_leer on public.liquidaciones for select to authenticated using (public.es_socio());

-- Metas: las ve quien tiene el módulo; las define el socio
drop policy if exists met_leer on public.metas;
create policy met_leer on public.metas for select to authenticated using ((public.puede('metas') or public.es_socio()) and public.puede_sucursal(sucursal_id));
drop policy if exists met_crear on public.metas;
create policy met_crear on public.metas for insert to authenticated with check (public.es_socio());
drop policy if exists met_editar on public.metas;
create policy met_editar on public.metas for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Alertas atendidas: cada uno las suyas
drop policy if exists ala_leer on public.alertas_atendidas;
create policy ala_leer on public.alertas_atendidas for select to authenticated using (usuario = auth.uid());

-- Fin de la fase 6. La app está completa.
