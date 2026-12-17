-- =====================================================================
--  APP DE CONTROL GASBOL S.R.L. — FASE 3: COSTOS Y CLIENTES
--  Pegar COMPLETO en Supabase → SQL Editor → Run (después de la fase 1 y 2).
--  Se puede volver a ejecutar sin perder datos.
--  Crea: mano de obra por servicio, ganancia de cada orden, gastos fijos
--  mensuales, punto de equilibrio diario por sucursal, lista "Por avisar"
--  con registro del resultado de cada aviso.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. MANO DE OBRA: costo fijo en Bs por servicio
--    Cada línea de servicio de la orden guarda el costo vigente al crearse,
--    así un cambio futuro no altera la ganancia de órdenes pasadas.
-- ---------------------------------------------------------------------
alter table public.servicios       add column if not exists costo_mo numeric(12,2) not null default 0;
alter table public.orden_servicios add column if not exists costo_mo numeric(12,2) not null default 0;
alter table public.servicios drop constraint if exists servicios_costo_mo_chk;
alter table public.servicios add constraint servicios_costo_mo_chk check (costo_mo >= 0);

create or replace function public.trg_orden_servicios_mo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('gasbol.migracion', true),'0') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    select costo_mo into new.costo_mo from public.servicios where id = new.servicio_id;
    new.costo_mo := coalesce(new.costo_mo, 0);
  else
    new.costo_mo := old.costo_mo;   -- solo lo cambia un socio con aplicar_mano_obra()
  end if;
  return new;
end $$;
-- el nombre empieza con "trg_orden_servicios_v…" + "z" para correr después de la validación
drop trigger if exists trg_orden_servicios_zmo on public.orden_servicios;
create trigger trg_orden_servicios_zmo before insert or update on public.orden_servicios
  for each row execute function public.trg_orden_servicios_mo();

-- Mano de obra y ganancia de una orden
-- ganancia = precio − costo de los productos (usados y vendidos) − mano de obra
create or replace function public.mano_obra_orden(o public.ordenes) returns numeric
language sql stable set search_path = public as $$
  select coalesce(sum(costo_mo), 0) from public.orden_servicios where orden_id = o.id and not anulado
$$;
-- Ganchos: importe y costo devueltos de una orden (los completa el módulo de finanzas)
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'dev_importe' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.dev_importe(p_orden uuid) returns numeric language sql stable as 'select 0::numeric'$f$;
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'dev_costo' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.dev_costo(p_orden uuid) returns numeric language sql stable as 'select 0::numeric'$f$;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_proc where proname = 'impuesto_orden' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.impuesto_orden(p_orden uuid) returns numeric language sql stable as 'select 0::numeric'$f$;
  end if;
end $$;
-- Ganancia = precio − devoluciones − impuestos de la factura − repuestos (menos los que volvieron) − mano de obra
create or replace function public.ganancia_orden(o public.ordenes) returns numeric
language sql stable set search_path = public as $$
  select o.precio - public.dev_importe(o.id) - public.impuesto_orden(o.id) - (o.costo_repuestos - public.dev_costo(o.id)) - public.mano_obra_orden(o)
$$;

-- El socio puede aplicar la mano de obra actual a órdenes ya registradas (desde una fecha)
create or replace function public.aplicar_mano_obra(p_desde date) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.es_socio() then raise exception 'Solo un socio puede hacer esto'; end if;
  perform set_config('gasbol.migracion', '1', true);
  update public.orden_servicios os set costo_mo = s.costo_mo
    from public.servicios s, public.ordenes o
   where s.id = os.servicio_id and o.id = os.orden_id and not os.anulado
     and (o.fecha_recibido at time zone 'America/La_Paz')::date >= p_desde
     and os.costo_mo <> s.costo_mo;
  get diagnostics n = row_count;
  perform set_config('gasbol.migracion', '0', true);
  return n;
end $$;

-- ---------------------------------------------------------------------
-- 2. GASTOS FIJOS MENSUALES (alquiler, sueldos, luz, agua, impuestos…)
--    Sucursal vacía = gasto general: se reparte en partes iguales entre
--    las sucursales activas. Nada se borra: se da de baja con "vigente hasta".
-- ---------------------------------------------------------------------
insert into public.gasto_conceptos (grupo_id, nombre, tipo)
select g.id, x.nombre, 'servicio' from public.gasto_grupos g,
  (values ('Sueldos'), ('Aportes y beneficios sociales')) x(nombre)
where g.nombre = 'Personal'
on conflict (grupo_id, nombre) do nothing;

create table if not exists public.gastos_fijos (
  id             uuid primary key default gen_random_uuid(),
  sucursal_id    uuid references public.sucursales(id),        -- null = general (se reparte)
  concepto_id    uuid not null references public.gasto_conceptos(id),
  detalle        text,
  monto_mensual  numeric(12,2) not null check (monto_mensual > 0),
  vigente_desde  date not null default date_trunc('month', now() at time zone 'America/La_Paz')::date,
  vigente_hasta  date,
  creado_por     uuid default auth.uid() references auth.users(id),
  creado         timestamptz not null default now(),
  check (vigente_hasta is null or vigente_hasta >= vigente_desde)
);

-- Gasto fijo mensual que le toca a una sucursal en una fecha
-- Los gastos generales se reparten entre sucursales con un dato real y verificable
-- (no un porcentaje elegido a mano). Por defecto: en proporción a los gastos fijos
-- propios de cada sucursal; el módulo de finanzas permite elegir ventas o unidades.
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'reparto_sucursal' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.reparto_sucursal(p_sucursal uuid, p_desde date, p_hasta date) returns numeric
      language sql stable security definer set search_path = public as $b$
      with propio as (select s.id, coalesce((select sum(g.monto_mensual) from public.gastos_fijos g where g.sucursal_id = s.id
                and g.vigente_desde <= p_hasta and (g.vigente_hasta is null or g.vigente_hasta >= p_desde)), 0) as m
                from public.sucursales s where s.activa),
           tot as (select sum(m) as t, count(*) as n from propio)
      select case when (select t from tot) > 0 then coalesce((select m from propio where id = p_sucursal), 0) / (select t from tot)
                  else case when exists (select 1 from propio where id = p_sucursal) then 1.0 / greatest((select n from tot), 1) else 0 end end
      $b$ $f$;
  end if;
end $$;

create or replace function public.gasto_fijo_mensual(p_sucursal uuid, p_fecha date) returns numeric
language sql stable security definer set search_path = public as $$
  with vig as (select * from public.gastos_fijos where vigente_desde <= p_fecha and (vigente_hasta is null or vigente_hasta >= p_fecha))
  select round(coalesce((select sum(monto_mensual) from vig where sucursal_id = p_sucursal), 0)
       + coalesce((select sum(monto_mensual) from vig where sucursal_id is null), 0)
         * public.reparto_sucursal(p_sucursal, date_trunc('month', p_fecha)::date, (date_trunc('month', p_fecha) + interval '1 month - 1 day')::date), 2)
$$;

-- ---------------------------------------------------------------------
-- 3. PUNTO DE EQUILIBRIO DIARIO Y GANANCIA (solo socios)
-- ---------------------------------------------------------------------
-- Órdenes terminadas (cuentan para la ganancia) en un rango de fechas
create or replace function public.ordenes_terminadas(p_sucursal uuid, p_desde date, p_hasta date)
returns setof public.ordenes
language sql stable security definer set search_path = public as $$
  select * from public.ordenes o
   where not o.anulado
     and o.estado in ('terminado','enviado_programa','cobrado','entregado')
     and o.fecha_terminado is not null
     and (o.fecha_terminado at time zone 'America/La_Paz')::date between p_desde and p_hasta
     and (p_sucursal is null or o.sucursal_id = p_sucursal)
$$;
revoke execute on function public.ordenes_terminadas(uuid, date, date) from public, anon, authenticated;

create or replace function public.es_mantenimiento(p_orden uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.orden_servicios os join public.servicios s on s.id = os.servicio_id
                  where os.orden_id = p_orden and not os.anulado and s.actualiza = 'mantenimiento')
$$;

create or replace function public.punto_equilibrio(p_sucursal uuid, p_fecha date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  f date := coalesce(p_fecha, public.hoy_bo());
  suc public.sucursales;
  gasto_mes numeric; gasto_dia numeric;
  margen numeric; n_hist int; fuente text;
  minimo int;
  r record; mes record;
begin
  if not public.es_socio() then raise exception 'Solo los socios ven costos y ganancias'; end if;
  select * into suc from public.sucursales where id = p_sucursal;
  if suc.id is null then raise exception 'Sucursal no encontrada'; end if;

  gasto_mes := public.gasto_fijo_mensual(p_sucursal, f);
  gasto_dia := round(gasto_mes / greatest(suc.dias_trabajo_mes, 1), 2);

  -- Ganancia promedio de un mantenimiento: últimos 60 días de esta sucursal
  select avg(public.ganancia_orden(o)), count(*) into margen, n_hist
    from public.ordenes_terminadas(p_sucursal, f - 60, f) o
   where o.tipo = 'taller' and public.es_mantenimiento(o.id);
  if n_hist >= 3 and margen > 0 then
    fuente := 'historial';
  else
    -- Pocas órdenes todavía: se usa el precio base del servicio de mantenimiento
    select s.precio_base - s.costo_mo into margen from public.servicios s
     where s.activo and s.actualiza = 'mantenimiento' order by s.orden, s.nombre limit 1;
    fuente := 'precio base';
  end if;
  margen := round(coalesce(margen, 0), 2);
  minimo := case when margen > 0 then ceil(gasto_dia / margen)::int end;

  select count(*) filter (where o.tipo = 'taller' and public.es_mantenimiento(o.id)) as mant,
         count(*) as ordenes,
         coalesce(sum(o.precio), 0) as ventas,
         coalesce(sum(public.ganancia_orden(o)), 0) as ganancia
    into r from public.ordenes_terminadas(p_sucursal, f, f) o;

  select count(*) filter (where o.tipo = 'taller' and public.es_mantenimiento(o.id)) as mant,
         coalesce(sum(o.precio), 0) as ventas,
         coalesce(sum(public.ganancia_orden(o)), 0) as ganancia
    into mes from public.ordenes_terminadas(p_sucursal, date_trunc('month', f)::date, f) o;

  return jsonb_build_object(
    'sucursal_id', suc.id, 'sucursal', suc.nombre, 'fecha', f,
    'gasto_mes', gasto_mes, 'dias_trabajo_mes', suc.dias_trabajo_mes, 'gasto_dia', gasto_dia,
    'margen_mantenimiento', margen, 'margen_fuente', fuente, 'margen_ordenes', n_hist,
    'minimo_mantenimientos', minimo,
    'mant_hoy', r.mant, 'ordenes_hoy', r.ordenes, 'ventas_hoy', r.ventas, 'ganancia_hoy', r.ganancia,
    'cubre_hoy', r.ganancia >= gasto_dia and gasto_dia > 0,
    'mant_mes', mes.mant, 'ventas_mes', mes.ventas, 'ganancia_mes', mes.ganancia,
    'resultado_mes', mes.ganancia - gasto_mes
  );
end $$;

-- Ganancia por servicio en un período (p_sucursal null = las dos sucursales)
-- Los repuestos usados se reparten entre los servicios de la orden según su precio.
create or replace function public.ganancia_por_servicio(p_sucursal uuid, p_desde date, p_hasta date)
returns table (servicio text, cantidad bigint, ingresos numeric, repuestos numeric, mano_obra numeric, ganancia numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.es_socio() then raise exception 'Solo los socios ven costos y ganancias'; end if;
  return query
  with o as (select * from public.ordenes_terminadas(p_sucursal, p_desde, p_hasta)),
  lineas as (
    select os.orden_id, s.nombre, os.precio, os.costo_mo,
           sum(os.precio) over (partition by os.orden_id) as tot,
           count(*) over (partition by os.orden_id) as n
      from public.orden_servicios os join o on o.id = os.orden_id
      join public.servicios s on s.id = os.servicio_id
     where not os.anulado),
  usados as (
    select r.orden_id, sum(r.cantidad * r.costo_unitario) as costo
      from public.orden_repuestos r join o on o.id = r.orden_id
     where not r.anulado and not r.vendido group by r.orden_id),
  por_linea as (
    select l.nombre, l.precio, l.costo_mo,
           round(coalesce(u.costo, 0) * case when l.tot > 0 then l.precio / l.tot else 1.0 / l.n end, 2) as rep
      from lineas l left join usados u on u.orden_id = l.orden_id),
  -- repuestos usados en órdenes sin servicios (raro): van a "Otros"
  huerfanos as (
    select u.costo from usados u where not exists (select 1 from lineas l where l.orden_id = u.orden_id)),
  vendidos as (
    select count(distinct r.orden_id) as cant, sum(r.cantidad * r.precio_unitario) as ing, sum(r.cantidad * r.costo_unitario) as cos
      from public.orden_repuestos r join o on o.id = r.orden_id
     where not r.anulado and r.vendido)
  select x.servicio, x.cantidad, x.ingresos, x.repuestos, x.mano_obra, x.ingresos - x.repuestos - x.mano_obra
    from (
      select p.nombre as servicio, count(*) as cantidad, sum(p.precio) as ingresos, sum(p.rep) as repuestos, sum(p.costo_mo) as mano_obra
        from por_linea p group by p.nombre
      union all
      select 'Venta de productos', v.cant, coalesce(v.ing, 0), coalesce(v.cos, 0), 0 from vendidos v where v.cant > 0
      union all
      select 'Repuestos sin servicio', count(*), 0, sum(h.costo), 0 from huerfanos h having count(*) > 0
    ) x
   order by 6 desc;
end $$;

-- Detalle de órdenes terminadas con su ganancia
create or replace function public.ordenes_con_ganancia(p_sucursal uuid, p_desde date, p_hasta date)
returns table (id uuid, numero bigint, fecha timestamptz, sucursal text, placa text, cliente text, servicios text,
               es_programa boolean, precio numeric, repuestos numeric, mano_obra numeric, ganancia numeric, tecnico text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.es_socio() then raise exception 'Solo los socios ven costos y ganancias'; end if;
  return query
  select o.id, o.numero, o.fecha_terminado, s.nombre, v.placa, coalesce(c.nombre, o.cliente_nombre),
         coalesce(o.servicios_texto, case when o.tipo = 'venta' then 'Venta' end), o.es_programa,
         o.precio, o.costo_repuestos, public.mano_obra_orden(o), public.ganancia_orden(o), p.nombre
    from public.ordenes_terminadas(p_sucursal, p_desde, p_hasta) o
    join public.sucursales s on s.id = o.sucursal_id
    left join public.vehiculos v on v.id = o.vehiculo_id
    left join public.clientes c on c.id = o.cliente_id
    left join public.profiles p on p.id = o.tecnico_id
   order by o.fecha_terminado desc;
end $$;

-- ---------------------------------------------------------------------
-- 4. SEGUIMIENTO DE CLIENTES: lista "Por avisar" y resultado de cada aviso
-- ---------------------------------------------------------------------
create table if not exists public.avisos_clientes (
  id               uuid primary key default gen_random_uuid(),
  vehiculo_id      uuid not null references public.vehiculos(id),
  sucursal_id      uuid references public.sucursales(id),
  tipo             text not null check (tipo in ('mantenimiento','recalificacion')),
  fecha_vence      date not null,
  resultado        text not null check (resultado in ('avisado','agendo','no_responde','ya_no_tiene','otro')),
  nota             text,
  volver_el        date,          -- volver a avisar desde esta fecha
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text
);
create index if not exists idx_avisos_veh on public.avisos_clientes(vehiculo_id, tipo, fecha_vence);

create or replace function public.trg_avisos_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.vehiculos;
begin
  if tg_op = 'INSERT' then
    select * into v from public.vehiculos where id = new.vehiculo_id;
    if v.id is null or v.anulado then raise exception 'Vehículo no encontrado'; end if;
    new.usuario := auth.uid(); new.creado := now(); new.anulado := false;
    if new.sucursal_id is null then
      new.sucursal_id := coalesce(v.sucursal_id, public.mi_sucursal());
    end if;
    if new.resultado in ('agendo','ya_no_tiene') then new.volver_el := null; end if;
    if new.volver_el is not null and new.volver_el <= public.hoy_bo() then
      raise exception 'La fecha para volver a avisar debe ser posterior a hoy';
    end if;
  else
    -- solo se puede anular (socio, con motivo)
    if (to_jsonb(new) - 'anulado' - 'motivo_anulacion') <> (to_jsonb(old) - 'anulado' - 'motivo_anulacion') or old.anulado then
      raise exception 'Un aviso registrado no se modifica; registra uno nuevo';
    end if;
    if not public.es_socio() then raise exception 'Solo un socio puede anular un aviso'; end if;
    if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_avisos_validar on public.avisos_clientes;
create trigger trg_avisos_validar before insert or update on public.avisos_clientes
  for each row execute function public.trg_avisos_validar();

-- Sucursal a la que "pertenece" un vehículo para avisar: la habitual, o la de su última orden
create or replace function public.sucursal_vehiculo(p_vehiculo uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(v.sucursal_id,
                  (select o.sucursal_id from public.ordenes o where o.vehiculo_id = v.id and not o.anulado
                    order by o.fecha_recibido desc limit 1))
    from public.vehiculos v where v.id = p_vehiculo
$$;

-- Lista "Por avisar": vencimientos de mantenimiento y recalificación en los próximos
-- N días (configuración) y los vencidos del último año que nadie atendió.
-- No aparecen: vehículos que están en el taller, los que ya agendaron o ya no
-- tienen el vehículo, y los que se pidió volver a avisar más adelante.
create or replace function public.por_avisar(p_sucursal uuid default null)
returns table (vehiculo_id uuid, placa text, cliente_id uuid, cliente text, whatsapp text,
               sucursal_id uuid, sucursal text, tipo text, fecha_vence date, dias int,
               cilindros text, ultimo_resultado text, ultimo_aviso timestamptz, ultima_nota text, avisos int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  hoy date := public.hoy_bo();
  dias_aviso int := coalesce((select c.dias_aviso from public.configuracion c where c.id = 1), 10);
  suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
begin
  if not public.puede('seguimiento') then raise exception 'No tienes acceso a "Por avisar"'; end if;
  return query
  with venc as (
    select v.id, 'mantenimiento'::text as tipo, v.prox_mantenimiento as fv, null::text as cil
      from public.vehiculos v where not v.anulado and v.prox_mantenimiento is not null
    union all
    select v.id, 'recalificacion', v.prox_recalificacion,
           (select string_agg('Cil. ' || c.posicion || coalesce(' (' || c.tamano || ')', ''), ', ' order by c.posicion)
              from public.cilindros c where c.vehiculo_id = v.id and c.activo and c.prox_recalificacion = v.prox_recalificacion)
      from public.vehiculos v where not v.anulado and v.prox_recalificacion is not null
  ),
  base as (
    select ve.*, public.sucursal_vehiculo(ve.id) as suc_id from venc ve
     where ve.fv between hoy - 365 and hoy + dias_aviso
  )
  select b.id, v.placa, cl.id, cl.nombre, cl.whatsapp, b.suc_id, s.nombre, b.tipo, b.fv, (b.fv - hoy)::int, b.cil,
         ua.resultado, ua.creado, ua.nota,
         (select count(*)::int from public.avisos_clientes a where a.vehiculo_id = b.id and a.tipo = b.tipo and a.fecha_vence = b.fv and not a.anulado)
    from base b
    join public.vehiculos v on v.id = b.id
    join public.clientes cl on cl.id = v.cliente_id and not cl.anulado
    left join public.sucursales s on s.id = b.suc_id
    left join lateral (select a.resultado, a.creado, a.nota, a.volver_el from public.avisos_clientes a
                        where a.vehiculo_id = b.id and a.tipo = b.tipo and a.fecha_vence = b.fv and not a.anulado
                        order by a.creado desc limit 1) ua on true
   where (suc is null or b.suc_id = suc or b.suc_id is null)
     and coalesce(ua.resultado, '') not in ('agendo','ya_no_tiene')
     and (ua.volver_el is null or ua.volver_el <= hoy)
     -- está en el taller ahora
     and not exists (select 1 from public.ordenes o where o.vehiculo_id = b.id and not o.anulado and o.estado <> 'entregado')
     -- dijo que ya no tiene el vehículo (después de su último trabajo)
     and not exists (select 1 from public.avisos_clientes a where a.vehiculo_id = b.id and not a.anulado and a.resultado = 'ya_no_tiene'
                       and a.creado > coalesce((select max(o.fecha_recibido) from public.ordenes o where o.vehiculo_id = b.id and not o.anulado), '-infinity'))
   order by b.fv, v.placa;
end $$;

-- Resumen de avisos de un período: cuántos se avisaron, agendaron y volvieron
create or replace function public.resumen_avisos(p_sucursal uuid, p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
  r jsonb;
begin
  if not public.puede('seguimiento') then raise exception 'No tienes acceso a "Por avisar"'; end if;
  with a as (
    select * from public.avisos_clientes x
     where not x.anulado and (x.creado at time zone 'America/La_Paz')::date between p_desde and p_hasta
       and (suc is null or x.sucursal_id = suc)),
  clientes_avisados as (
    select distinct on (a.vehiculo_id, a.tipo, a.fecha_vence) a.* from a order by a.vehiculo_id, a.tipo, a.fecha_vence, a.creado)
  select jsonb_build_object(
    'avisos', (select count(*) from a),
    'vehiculos', (select count(*) from clientes_avisados),
    'agendaron', (select count(distinct (vehiculo_id, tipo, fecha_vence)) from a where resultado = 'agendo'),
    'no_responden', (select count(*) from a where resultado = 'no_responde'),
    'ya_no_tienen', (select count(*) from a where resultado = 'ya_no_tiene'),
    'volvieron', (select count(*) from clientes_avisados ca where exists (
                    select 1 from public.ordenes o where o.vehiculo_id = ca.vehiculo_id and not o.anulado
                       and o.tipo = 'taller' and o.fecha_recibido >= ca.creado and o.fecha_recibido < ca.creado + interval '45 days'))
  ) into r;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 5. AUDITORÍA Y PERMISOS
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['gastos_fijos','avisos_clientes'] loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

alter table public.gastos_fijos    enable row level security;
alter table public.avisos_clientes enable row level security;

-- Gastos fijos: solo socios (costos protegidos)
drop policy if exists gf_leer on public.gastos_fijos;
create policy gf_leer on public.gastos_fijos for select to authenticated using (public.es_socio());
drop policy if exists gf_crear on public.gastos_fijos;
create policy gf_crear on public.gastos_fijos for insert to authenticated with check (public.es_socio());
drop policy if exists gf_editar on public.gastos_fijos;
create policy gf_editar on public.gastos_fijos for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Avisos: quien tiene "Por avisar" ve los de su sucursal; con "modificar" registra
drop policy if exists av_leer on public.avisos_clientes;
create policy av_leer on public.avisos_clientes for select to authenticated
  using (public.puede('seguimiento') and (public.es_socio() or sucursal_id is null or sucursal_id = public.mi_sucursal()));
drop policy if exists av_crear on public.avisos_clientes;
create policy av_crear on public.avisos_clientes for insert to authenticated
  with check (public.puede('seguimiento','editar'));
drop policy if exists av_anular on public.avisos_clientes;
create policy av_anular on public.avisos_clientes for update to authenticated
  using (public.es_socio()) with check (public.es_socio());

-- Fin de la fase 3
