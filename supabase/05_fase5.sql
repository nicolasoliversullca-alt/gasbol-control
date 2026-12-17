-- =====================================================================
--  APP DE CONTROL GASBOL S.R.L. — FASE 5: INVENTARIO
--  Pegar COMPLETO en Supabase → SQL Editor → Run (después de las fases 1 a 4).
--  Se puede volver a ejecutar sin perder datos.
--  Crea: stock protegido (solo cambia por orden, venta, compra, traspaso,
--  ajuste aprobado o conteo), ajustes con aprobación del socio, traspasos
--  entre sucursales, conteo físico mensual cruzado, registro de cilindros
--  y equipos por número de serie, e importación de productos desde Excel.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. TIPOS DE MOVIMIENTO NUEVOS
-- ---------------------------------------------------------------------
alter table public.movimientos_inventario drop constraint if exists movimientos_inventario_tipo_check;
alter table public.movimientos_inventario add constraint movimientos_inventario_tipo_check
  check (tipo in ('compra','uso','venta','traspaso_salida','traspaso_entrada','ajuste','anulacion','conteo','stock_inicial'));

-- ---------------------------------------------------------------------
-- 1. STOCK PROTEGIDO (regla 2: sin orden no sale repuesto)
--    La cantidad solo cambia por las funciones de la app. El socio sigue
--    pudiendo cambiar el stock MÍNIMO de cada sucursal.
-- ---------------------------------------------------------------------
create or replace function public.trg_stock_ajuste() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cantidad <> old.cantidad and coalesce(current_setting('gasbol.mov_interno', true),'0') <> '1' then
    raise exception 'El stock no se cambia a mano: usa un ajuste (lo aprueba un socio), un traspaso o el conteo físico';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 2. CILINDROS Y EQUIPOS CON NÚMERO DE SERIE
--    Cada unidad con serie se sigue: en qué sucursal está, si viaja en un
--    traspaso o si ya salió en una orden.
-- ---------------------------------------------------------------------
create table if not exists public.inventario_series (
  id             uuid primary key default gen_random_uuid(),
  producto_id    uuid not null references public.productos(id),
  nro_serie      text not null,
  sucursal_id    uuid references public.sucursales(id),
  estado         text not null default 'en_stock' check (estado in ('en_stock','en_traspaso','salio','baja')),
  orden_id       uuid references public.ordenes(id),
  origen         text,
  fecha_entrada  timestamptz not null default now(),
  fecha_salida   timestamptz,
  unique (producto_id, nro_serie)
);

-- Al cargar un producto con serie en una orden: la unidad debe estar en el stock de esa sucursal
-- (si no estaba registrada, se registra; así funciona también con el stock cargado antes de esta fase)
create or replace function public.trg_repuestos_series() returns trigger
language plpgsql security definer set search_path = public as $$
declare o public.ordenes; p public.productos; s public.inventario_series; nom text;
begin
  select * into p from public.productos where id = new.producto_id;
  if not p.lleva_serie or new.nro_serie is null then return new; end if;
  select * into o from public.ordenes where id = new.orden_id;
  select * into s from public.inventario_series where producto_id = p.id and nro_serie = new.nro_serie;
  if tg_op = 'INSERT' then
    if new.cantidad <> 1 then raise exception '% lleva número de serie: se carga de a uno (cantidad 1)', p.nombre; end if;
    if s.id is not null then
      if s.estado = 'salio' then
        raise exception '% N° % ya salió en otra orden', p.nombre, new.nro_serie;
      elsif s.estado = 'en_traspaso' then
        raise exception '% N° % está viajando en un traspaso; primero hay que recibirlo', p.nombre, new.nro_serie;
      elsif s.sucursal_id is distinct from o.sucursal_id then
        select nombre into nom from public.sucursales where id = s.sucursal_id;
        raise exception '% N° % está en la sucursal %; primero haz un traspaso', p.nombre, new.nro_serie, coalesce(nom, '—');
      end if;
      update public.inventario_series set estado = 'salio', orden_id = o.id, fecha_salida = now() where id = s.id;
    else
      insert into public.inventario_series (producto_id, nro_serie, sucursal_id, estado, orden_id, origen, fecha_salida)
      values (p.id, new.nro_serie, o.sucursal_id, 'salio', o.id, 'Registrado al usarse en la orden N° ' || o.numero, now());
    end if;
  elsif new.anulado and not old.anulado and s.id is not null and s.orden_id = o.id then
    update public.inventario_series set estado = 'en_stock', orden_id = null, fecha_salida = null, sucursal_id = o.sucursal_id where id = s.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_repuestos_series on public.orden_repuestos;
create trigger trg_repuestos_series after insert or update on public.orden_repuestos
  for each row execute function public.trg_repuestos_series();

-- Registra unidades con serie que entran a una sucursal
create or replace function public.entrar_series(p_producto uuid, p_sucursal uuid, p_series text[], p_cantidad numeric, p_origen text) returns void
language plpgsql security definer set search_path = public as $$
declare p public.productos; x text; s public.inventario_series; n int := 0;
begin
  select * into p from public.productos where id = p_producto;
  if not p.lleva_serie then return; end if;
  p_series := array(select distinct btrim(v) from unnest(coalesce(p_series, '{}')) v where btrim(v) <> '');
  if coalesce(array_length(p_series, 1), 0) <> p_cantidad then
    raise exception '% lleva número de serie: escribe los % número(s) de serie', p.nombre, p_cantidad;
  end if;
  foreach x in array p_series loop
    select * into s from public.inventario_series where producto_id = p.id and nro_serie = x;
    if s.id is not null and s.estado in ('en_stock','en_traspaso') then
      raise exception '% N° % ya está registrado en el inventario', p.nombre, x;
    end if;
    if s.id is not null then
      update public.inventario_series set sucursal_id = p_sucursal, estado = 'en_stock', orden_id = null, origen = p_origen,
        fecha_entrada = now(), fecha_salida = null where id = s.id;
    else
      insert into public.inventario_series (producto_id, nro_serie, sucursal_id, origen) values (p.id, x, p_sucursal, p_origen);
    end if;
    n := n + 1;
  end loop;
end $$;

-- Series disponibles de un producto en una sucursal (para elegir en la orden)
create or replace function public.series_disponibles(p_producto uuid, p_sucursal uuid) returns setof text
language sql stable security definer set search_path = public as $$
  select nro_serie from public.inventario_series
   where producto_id = p_producto and sucursal_id = p_sucursal and estado = 'en_stock'
     and public.mi_rol() is not null and (public.es_socio() or p_sucursal = public.mi_sucursal())
   order by nro_serie
$$;

-- ---------------------------------------------------------------------
-- 3. AJUSTES DE INVENTARIO (los aprueba un socio)
--    Para corregir roturas, pérdidas, devoluciones o cargar el stock inicial.
--    Si lo pide un socio, queda aprobado al registrarse.
-- ---------------------------------------------------------------------
create sequence if not exists public.ajustes_numero_seq;
create table if not exists public.ajustes_inventario (
  id              uuid primary key default gen_random_uuid(),
  numero          bigint not null default nextval('public.ajustes_numero_seq') unique,
  sucursal_id     uuid not null references public.sucursales(id),
  producto_id     uuid not null references public.productos(id),
  cantidad        numeric(12,2) not null check (cantidad <> 0),     -- + suma, − resta
  motivo          text not null,
  es_inicial      boolean not null default false,
  series          text[] not null default '{}',
  estado          text not null default 'por_aprobar' check (estado in ('por_aprobar','aprobado','rechazado')),
  solicitado_por  uuid default auth.uid() references auth.users(id),
  creado          timestamptz not null default now(),
  aprobado_por    uuid references auth.users(id),
  aprobado_en     timestamptz,
  motivo_rechazo  text
);

create or replace function public.aplicar_ajuste(p_ajuste uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.ajustes_inventario; p public.productos; x text;
begin
  select * into a from public.ajustes_inventario where id = p_ajuste;
  select * into p from public.productos where id = a.producto_id;
  if p.lleva_serie then
    if a.cantidad > 0 then
      perform public.entrar_series(p.id, a.sucursal_id, a.series, a.cantidad, 'Ajuste N° ' || a.numero);
    else
      if coalesce(array_length(a.series, 1), 0) <> -a.cantidad then
        raise exception '% lleva número de serie: indica cuál(es) sale(n)', p.nombre;
      end if;
      foreach x in array a.series loop
        update public.inventario_series set estado = 'baja', fecha_salida = now(), origen = coalesce(origen,'') || ' · baja por ajuste N° ' || a.numero
         where producto_id = p.id and nro_serie = btrim(x) and sucursal_id = a.sucursal_id and estado = 'en_stock';
        if not found then raise exception '% N° % no está en el stock de esa sucursal', p.nombre, x; end if;
      end loop;
    end if;
  end if;
  perform public.mover_stock(a.producto_id, a.sucursal_id, a.cantidad, case when a.es_inicial then 'stock_inicial' else 'ajuste' end,
                             null, 'Ajuste N° ' || a.numero || ': ' || a.motivo);
end $$;
revoke execute on function public.aplicar_ajuste(uuid) from public, anon, authenticated;

create or replace function public.pedir_ajuste(p_sucursal uuid, p_producto uuid, p_cantidad numeric, p_motivo text,
                                               p_inicial boolean default false, p_series text[] default '{}') returns text
language plpgsql security definer set search_path = public as $$
declare aid uuid; suc uuid;
begin
  if not public.puede('inventario','editar') then raise exception 'No tienes permiso para pedir ajustes'; end if;
  suc := case when public.es_socio() then coalesce(p_sucursal, public.mi_sucursal()) else public.mi_sucursal() end;
  if suc is null then raise exception 'Elige la sucursal'; end if;
  if coalesce(p_cantidad, 0) = 0 then raise exception 'La cantidad no puede ser 0'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo del ajuste'; end if;
  if p_inicial and p_cantidad < 0 then raise exception 'El stock inicial no puede ser negativo'; end if;
  insert into public.ajustes_inventario (sucursal_id, producto_id, cantidad, motivo, es_inicial, series)
  values (suc, p_producto, p_cantidad, btrim(p_motivo), coalesce(p_inicial,false), coalesce(p_series,'{}'))
  returning id into aid;
  if public.es_socio() then
    update public.ajustes_inventario set estado = 'aprobado', aprobado_por = auth.uid(), aprobado_en = now() where id = aid;
    perform public.aplicar_ajuste(aid);
    return 'Ajuste registrado y aplicado al stock.';
  end if;
  return 'Ajuste pedido. Se aplica cuando lo apruebe un socio.';
end $$;

create or replace function public.resolver_ajuste(p_ajuste uuid, p_aprobar boolean, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a public.ajustes_inventario;
begin
  if not public.es_socio() then raise exception 'Solo un socio aprueba ajustes'; end if;
  select * into a from public.ajustes_inventario where id = p_ajuste for update;
  if a.id is null or a.estado <> 'por_aprobar' then raise exception 'Este ajuste ya fue resuelto'; end if;
  if p_aprobar then
    update public.ajustes_inventario set estado = 'aprobado', aprobado_por = auth.uid(), aprobado_en = now() where id = a.id;
    perform public.aplicar_ajuste(a.id);
  else
    if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe por qué se rechaza'; end if;
    update public.ajustes_inventario set estado = 'rechazado', aprobado_por = auth.uid(), aprobado_en = now(), motivo_rechazo = p_motivo where id = a.id;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. TRASPASOS ENTRE SUCURSALES
--    Al enviar, el stock sale del origen ("en camino"); al recibir, entra al destino.
-- ---------------------------------------------------------------------
create sequence if not exists public.traspasos_numero_seq;
create table if not exists public.traspasos (
  id               uuid primary key default gen_random_uuid(),
  numero           bigint not null default nextval('public.traspasos_numero_seq') unique,
  origen_id        uuid not null references public.sucursales(id),
  destino_id       uuid not null references public.sucursales(id),
  estado           text not null default 'enviado' check (estado in ('enviado','recibido','anulado')),
  nota             text,
  enviado_por      uuid default auth.uid() references auth.users(id),
  enviado_en       timestamptz not null default now(),
  recibido_por     uuid references auth.users(id),
  recibido_en      timestamptz,
  motivo_anulacion text,
  check (origen_id <> destino_id)
);
create table if not exists public.traspaso_items (
  id           uuid primary key default gen_random_uuid(),
  traspaso_id  uuid not null references public.traspasos(id),
  producto_id  uuid not null references public.productos(id),
  cantidad     numeric(12,2) not null check (cantidad > 0),
  series       text[] not null default '{}'
);

-- p = {origen_id, destino_id, nota, items:[{producto_id, cantidad, series:[...]}]}
create or replace function public.enviar_traspaso(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare t public.traspasos; it jsonb; pr public.productos; ori uuid; ser text[]; x text; disp numeric;
begin
  if not public.puede('inventario','editar') then raise exception 'No tienes permiso para hacer traspasos'; end if;
  ori := case when public.es_socio() then (p->>'origen_id')::uuid else public.mi_sucursal() end;
  if ori is null or (p->>'destino_id') is null then raise exception 'Elige la sucursal de origen y la de destino'; end if;
  if ori = (p->>'destino_id')::uuid then raise exception 'El origen y el destino deben ser distintos'; end if;
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Agrega los productos que se envían'; end if;
  insert into public.traspasos (origen_id, destino_id, nota) values (ori, (p->>'destino_id')::uuid, nullif(btrim(p->>'nota'),''))
  returning * into t;
  for it in select * from jsonb_array_elements(p->'items') loop
    select * into pr from public.productos where id = (it->>'producto_id')::uuid;
    if (it->>'cantidad')::numeric <= 0 then raise exception 'Las cantidades deben ser mayores a 0'; end if;
    select coalesce(cantidad, 0) into disp from public.stock where producto_id = pr.id and sucursal_id = ori;
    if coalesce(disp, 0) < (it->>'cantidad')::numeric then
      raise exception 'No hay suficiente % en la sucursal de origen (hay %)', pr.nombre, coalesce(disp, 0);
    end if;
    ser := array(select btrim(v) from jsonb_array_elements_text(coalesce(it->'series','[]')) v where btrim(v) <> '');
    if pr.lleva_serie then
      if coalesce(array_length(ser, 1), 0) <> (it->>'cantidad')::numeric then
        raise exception '% lleva número de serie: elige cuál(es) se envía(n)', pr.nombre;
      end if;
      foreach x in array ser loop
        update public.inventario_series set estado = 'en_traspaso'
         where producto_id = pr.id and nro_serie = x and sucursal_id = ori and estado = 'en_stock';
        if not found then raise exception '% N° % no está en el stock de la sucursal de origen', pr.nombre, x; end if;
      end loop;
    end if;
    insert into public.traspaso_items (traspaso_id, producto_id, cantidad, series) values (t.id, pr.id, (it->>'cantidad')::numeric, coalesce(ser, '{}'));
    perform public.mover_stock(pr.id, ori, -(it->>'cantidad')::numeric, 'traspaso_salida', null, 'Traspaso N° ' || t.numero);
  end loop;
  return t.numero;
end $$;

create or replace function public.recibir_traspaso(p_traspaso uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t public.traspasos; it public.traspaso_items;
begin
  if not public.puede('inventario','editar') then raise exception 'No tienes permiso'; end if;
  select * into t from public.traspasos where id = p_traspaso for update;
  if t.id is null or t.estado <> 'enviado' then raise exception 'Este traspaso no está en camino'; end if;
  if not public.es_socio() and t.destino_id <> public.mi_sucursal() then raise exception 'Solo la sucursal de destino lo recibe'; end if;
  for it in select * from public.traspaso_items where traspaso_id = t.id loop
    perform public.mover_stock(it.producto_id, t.destino_id, it.cantidad, 'traspaso_entrada', null, 'Traspaso N° ' || t.numero);
    update public.inventario_series set estado = 'en_stock', sucursal_id = t.destino_id
     where producto_id = it.producto_id and nro_serie = any(it.series) and estado = 'en_traspaso';
  end loop;
  update public.traspasos set estado = 'recibido', recibido_por = auth.uid(), recibido_en = now() where id = t.id;
end $$;

create or replace function public.anular_traspaso(p_traspaso uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.traspasos; it public.traspaso_items;
begin
  if not public.es_socio() then raise exception 'Solo un socio anula traspasos'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  select * into t from public.traspasos where id = p_traspaso for update;
  if t.id is null or t.estado <> 'enviado' then raise exception 'Solo se anula un traspaso que todavía no se recibió'; end if;
  for it in select * from public.traspaso_items where traspaso_id = t.id loop
    perform public.mover_stock(it.producto_id, t.origen_id, it.cantidad, 'anulacion', null, 'Traspaso N° ' || t.numero || ' anulado: ' || p_motivo);
    update public.inventario_series set estado = 'en_stock'
     where producto_id = it.producto_id and nro_serie = any(it.series) and estado = 'en_traspaso';
  end loop;
  update public.traspasos set estado = 'anulado', motivo_anulacion = p_motivo where id = t.id;
end $$;

-- ---------------------------------------------------------------------
-- 5. CONTEO FÍSICO MENSUAL CRUZADO (regla 10)
--    Cada mes, cada sucursal se cuenta una vez y lo cuenta el socio de la
--    OTRA sucursal. Al cerrar, el stock queda igual a lo contado y la
--    diferencia (en cantidad y en Bs) queda registrada.
-- ---------------------------------------------------------------------
create table if not exists public.conteos (
  id            uuid primary key default gen_random_uuid(),
  sucursal_id   uuid not null references public.sucursales(id),
  mes           date not null,
  asignado_a    uuid references auth.users(id),
  estado        text not null default 'pendiente' check (estado in ('pendiente','en_curso','cerrado')),
  iniciado_en   timestamptz,
  cerrado_por   uuid references auth.users(id),
  cerrado_en    timestamptz,
  explicacion   text,
  faltante_bs   numeric(12,2),
  sobrante_bs   numeric(12,2),
  unique (sucursal_id, mes)
);
create table if not exists public.conteo_items (
  id              uuid primary key default gen_random_uuid(),
  conteo_id       uuid not null references public.conteos(id),
  producto_id     uuid not null references public.productos(id),
  contado         numeric(12,2),
  sistema         numeric(12,2),        -- se guarda al cerrar
  costo_unitario  numeric(12,2),
  unique (conteo_id, producto_id)
);

-- Socio que cuenta una sucursal: el responsable de otra sucursal (si no hay, otro socio)
create or replace function public.socio_para_contar(p_sucursal uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select s.socio_responsable from public.sucursales s
      join public.profiles p on p.id = s.socio_responsable and p.activo and p.rol = 'socio'
      where s.activa and s.id <> p_sucursal
        and s.socio_responsable is distinct from (select socio_responsable from public.sucursales where id = p_sucursal)
      order by s.nombre limit 1),
    (select p.id from public.profiles p where p.rol = 'socio' and p.activo
        and p.id is distinct from (select socio_responsable from public.sucursales where id = p_sucursal)
      order by p.es_principal desc, p.nombre limit 1))
$$;

-- Crea los conteos del mes (si faltan) y los devuelve
create or replace function public.conteos_del_mes(p_mes date default null)
returns table (id uuid, sucursal_id uuid, sucursal text, mes date, asignado_a uuid, asignado text, estado text,
               cerrado_en timestamptz, faltante_bs numeric, sobrante_bs numeric, explicacion text, productos int, contados int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare m date := date_trunc('month', coalesce(p_mes, public.hoy_bo()))::date;
begin
  if not public.puede('inventario') then raise exception 'No tienes acceso al inventario'; end if;
  if m <= date_trunc('month', public.hoy_bo())::date then
    insert into public.conteos (sucursal_id, mes, asignado_a)
    select s.id, m, public.socio_para_contar(s.id) from public.sucursales s where s.activa
    on conflict (sucursal_id, mes) do nothing;
  end if;
  return query
  select c.id, c.sucursal_id, s.nombre, c.mes, c.asignado_a, p.nombre, c.estado, c.cerrado_en, c.faltante_bs, c.sobrante_bs, c.explicacion,
         (select count(*)::int from public.conteo_items i where i.conteo_id = c.id),
         (select count(*)::int from public.conteo_items i where i.conteo_id = c.id and i.contado is not null)
    from public.conteos c join public.sucursales s on s.id = c.sucursal_id left join public.profiles p on p.id = c.asignado_a
   where c.mes = m and (public.es_socio() or c.sucursal_id = public.mi_sucursal())
   order by s.nombre;
end $$;

create or replace function public.reasignar_conteo(p_conteo uuid, p_socio uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo un socio reasigna el conteo'; end if;
  if not exists (select 1 from public.profiles where id = p_socio and rol = 'socio' and activo) then raise exception 'Elige un socio activo'; end if;
  update public.conteos set asignado_a = p_socio where id = p_conteo and estado <> 'cerrado';
  if not found then raise exception 'El conteo ya está cerrado'; end if;
end $$;

-- Empieza el conteo: arma la lista de productos activos de la sucursal
create or replace function public.iniciar_conteo(p_conteo uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conteos;
begin
  select * into c from public.conteos where id = p_conteo for update;
  if c.id is null then raise exception 'Conteo no encontrado'; end if;
  if c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado = 'cerrado' then raise exception 'El conteo ya está cerrado'; end if;
  insert into public.conteo_items (conteo_id, producto_id)
  select c.id, p.id from public.productos p
   where p.activo or exists (select 1 from public.stock s where s.producto_id = p.id and s.sucursal_id = c.sucursal_id and s.cantidad <> 0)
  on conflict (conteo_id, producto_id) do nothing;
  update public.conteos set estado = 'en_curso', iniciado_en = coalesce(iniciado_en, now()) where id = c.id;
end $$;

-- Lista del conteo con el stock del sistema en este momento
create or replace function public.conteo_detalle(p_conteo uuid)
returns table (item_id uuid, producto_id uuid, codigo text, nombre text, categoria text, lleva_serie boolean,
               sistema numeric, contado numeric, costo numeric, series text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare c public.conteos;
begin
  select * into c from public.conteos where id = p_conteo;
  if c.id is null then raise exception 'Conteo no encontrado'; end if;
  if not (public.es_socio() or c.sucursal_id = public.mi_sucursal()) then raise exception 'No tienes acceso a este conteo'; end if;
  return query
  select i.id, p.id, p.codigo, p.nombre, p.categoria, p.lleva_serie,
         case when c.estado = 'cerrado' then i.sistema else coalesce((select s.cantidad from public.stock s where s.producto_id = p.id and s.sucursal_id = c.sucursal_id), 0) end,
         i.contado,
         case when c.estado = 'cerrado' then i.costo_unitario else p.costo end,
         (select string_agg(x.nro_serie, ', ' order by x.nro_serie) from public.inventario_series x
           where x.producto_id = p.id and x.sucursal_id = c.sucursal_id and x.estado = 'en_stock')
    from public.conteo_items i join public.productos p on p.id = i.producto_id
   where i.conteo_id = c.id
   order by p.categoria nulls last, p.nombre;
end $$;

-- Guarda lo contado (se puede ir guardando de a poco). p = [{item_id, contado}]
create or replace function public.guardar_conteo(p_conteo uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conteos; it jsonb;
begin
  select * into c from public.conteos where id = p_conteo;
  if c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado <> 'en_curso' then raise exception 'El conteo no está en curso'; end if;
  for it in select * from jsonb_array_elements(p) loop
    if nullif(it->>'contado','') is not null and (it->>'contado')::numeric < 0 then raise exception 'Lo contado no puede ser negativo'; end if;
    update public.conteo_items set contado = nullif(it->>'contado','')::numeric where id = (it->>'item_id')::uuid and conteo_id = c.id;
  end loop;
end $$;

-- Cierra el conteo: el stock queda igual a lo contado y la diferencia se registra
create or replace function public.cerrar_conteo(p_conteo uuid, p_explicacion text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.conteos; i record; dif numeric; falt numeric := 0; sobr numeric := 0; mes text;
begin
  select * into c from public.conteos where id = p_conteo for update;
  if c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado <> 'en_curso' then raise exception 'El conteo no está en curso'; end if;
  if exists (select 1 from public.conteo_items where conteo_id = c.id and contado is null) then
    raise exception 'Faltan productos por contar (pon 0 si no hay)';
  end if;
  mes := to_char(c.mes, 'MM/YYYY');
  for i in select ci.id, ci.producto_id, ci.contado, p.costo, coalesce(s.cantidad, 0) as sistema
             from public.conteo_items ci join public.productos p on p.id = ci.producto_id
             left join public.stock s on s.producto_id = ci.producto_id and s.sucursal_id = c.sucursal_id
            where ci.conteo_id = c.id loop
    dif := i.contado - i.sistema;
    update public.conteo_items set sistema = i.sistema, costo_unitario = i.costo where id = i.id;
    if dif <> 0 then
      perform public.mover_stock(i.producto_id, c.sucursal_id, dif, 'conteo', null, 'Conteo físico ' || mes);
      if dif < 0 then falt := falt + (-dif) * i.costo; else sobr := sobr + dif * i.costo; end if;
    end if;
  end loop;
  if (falt > 0 or sobr > 0) and coalesce(btrim(p_explicacion),'') = '' then
    raise exception 'Hay diferencias: escribe la explicación';
  end if;
  update public.conteos set estado = 'cerrado', cerrado_por = auth.uid(), cerrado_en = now(),
    explicacion = nullif(btrim(p_explicacion),''), faltante_bs = falt, sobrante_bs = sobr where id = c.id;
  return jsonb_build_object('faltante', round(falt, 2), 'sobrante', round(sobr, 2));
end $$;

-- ---------------------------------------------------------------------
-- 6. COMPRAS: recibir con números de serie
--    p_series = {"<id del ítem>": ["serie1","serie2"]}
-- ---------------------------------------------------------------------
-- Gancho: actualizar el costo del producto al recibir (el módulo de finanzas usa costo promedio ponderado)
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'aplicar_costo_compra' and pronamespace = 'public'::regnamespace) then
    execute $f$create function public.aplicar_costo_compra(p_item uuid) returns void language sql as
      'update public.productos p set costo = i.costo_unitario from public.compra_items i where i.id = p_item and p.id = i.producto_id'$f$;
  end if;
end $$;

create or replace function public.recibir_compra_series(p_compra uuid, p_series jsonb default '{}') returns void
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
    perform public.entrar_series(it.producto_id, c.sucursal_id,
      array(select jsonb_array_elements_text(coalesce(p_series->(it.id::text), '[]'))), it.cantidad, 'Compra N° ' || c.numero);
    perform public.mover_stock(it.producto_id, c.sucursal_id, it.cantidad, 'compra', null, 'Compra N° ' || c.numero);
    perform public.aplicar_costo_compra(it.id);
  end loop;
  update public.compras set recibida = true, fecha_recibida = now() where id = c.id;
end $$;
create or replace function public.recibir_compra(p_compra uuid) returns void
language sql security definer set search_path = public as $$
  select public.recibir_compra_series(p_compra, '{}'::jsonb)
$$;

-- ---------------------------------------------------------------------
-- 7. IMPORTAR PRODUCTOS DESDE EXCEL (solo socios)
--    p = [{codigo, nombre, categoria, costo, precio, lleva_serie, stock:{"<sucursal>": {cantidad, minimo}}}]
--    El stock inicial se carga solo si esa sucursal todavía no tiene
--    movimientos de ese producto (para no pisar el stock real).
-- ---------------------------------------------------------------------
create or replace function public.importar_productos(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; pid uuid; s record; cant numeric; mini numeric; nuevos int := 0; actualizados int := 0; stocks int := 0;
  avisos text[] := '{}'; fila int := 1; cod text; existe boolean;
begin
  if not public.es_socio() then raise exception 'Solo un socio importa productos'; end if;
  for r in select * from jsonb_array_elements(p) loop
    fila := fila + 1;
    cod := upper(btrim(r->>'codigo'));
    if coalesce(cod,'') = '' or coalesce(btrim(r->>'nombre'),'') = '' then
      avisos := avisos || ('Fila ' || fila || ': falta el código o el nombre'); continue;
    end if;
    select id into pid from public.productos where codigo = cod;
    existe := pid is not null;
    if existe then
      update public.productos set nombre = btrim(r->>'nombre'), categoria = coalesce(nullif(btrim(r->>'categoria'),''), categoria),
        costo = coalesce(nullif(r->>'costo','')::numeric, costo), precio = coalesce(nullif(r->>'precio','')::numeric, precio),
        lleva_serie = coalesce((r->>'lleva_serie')::boolean, lleva_serie) where id = pid;
      actualizados := actualizados + 1;
    else
      insert into public.productos (codigo, nombre, categoria, costo, precio, lleva_serie)
      values (cod, btrim(r->>'nombre'), nullif(btrim(r->>'categoria'),''), coalesce(nullif(r->>'costo','')::numeric, 0),
              coalesce(nullif(r->>'precio','')::numeric, 0), coalesce((r->>'lleva_serie')::boolean, false))
      returning id into pid;
      nuevos := nuevos + 1;
    end if;
    for s in select su.id, su.nombre from public.sucursales su where su.activa loop
      cant := nullif(r->'stock'->s.nombre->>'cantidad','')::numeric;
      mini := nullif(r->'stock'->s.nombre->>'minimo','')::numeric;
      insert into public.stock (producto_id, sucursal_id) values (pid, s.id) on conflict do nothing;
      if mini is not null then update public.stock set minimo = mini where producto_id = pid and sucursal_id = s.id; end if;
      if cant is not null and cant <> 0 then
        if exists (select 1 from public.movimientos_inventario m where m.producto_id = pid and m.sucursal_id = s.id) then
          avisos := avisos || ('Fila ' || fila || ' (' || cod || '): ' || s.nombre || ' ya tiene movimientos; no se cambió su stock');
        elsif (select lleva_serie from public.productos where id = pid) then
          avisos := avisos || ('Fila ' || fila || ' (' || cod || '): lleva número de serie; carga su stock con un ajuste indicando las series');
        elsif cant < 0 then
          avisos := avisos || ('Fila ' || fila || ' (' || cod || '): el stock no puede ser negativo');
        else
          perform public.mover_stock(pid, s.id, cant, 'stock_inicial', null, 'Stock inicial (importación)');
          stocks := stocks + 1;
        end if;
      end if;
    end loop;
  end loop;
  return jsonb_build_object('nuevos', nuevos, 'actualizados', actualizados, 'stocks', stocks, 'avisos', to_jsonb(avisos));
end $$;

-- ---------------------------------------------------------------------
-- 8. RESUMEN DE INVENTARIO POR SUCURSAL
-- ---------------------------------------------------------------------
create or replace function public.resumen_inventario()
returns table (sucursal_id uuid, sucursal text, valorizado numeric, bajo_minimo int, negativos int, traspasos_por_recibir int,
               ajustes_por_aprobar int, ultimo_conteo date, faltante_ultimo numeric)
language sql stable security definer set search_path = public as $$
  select s.id, s.nombre,
    round(coalesce((select sum(greatest(st.cantidad, 0) * p.costo) from public.stock st join public.productos p on p.id = st.producto_id where st.sucursal_id = s.id), 0), 2),
    (select count(*)::int from public.stock st join public.productos p on p.id = st.producto_id where st.sucursal_id = s.id and p.activo and st.minimo > 0 and st.cantidad < st.minimo),
    (select count(*)::int from public.stock st where st.sucursal_id = s.id and st.cantidad < 0),
    (select count(*)::int from public.traspasos t where t.destino_id = s.id and t.estado = 'enviado'),
    (select count(*)::int from public.ajustes_inventario a where a.sucursal_id = s.id and a.estado = 'por_aprobar'),
    (select max(c.mes) from public.conteos c where c.sucursal_id = s.id and c.estado = 'cerrado'),
    (select c.faltante_bs from public.conteos c where c.sucursal_id = s.id and c.estado = 'cerrado' order by c.mes desc limit 1)
  from public.sucursales s
  where s.activa and public.puede('inventario') and public.puede_sucursal(s.id)
  order by s.nombre
$$;

-- ---------------------------------------------------------------------
-- 9. AUDITORÍA Y PERMISOS
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['inventario_series','ajustes_inventario','traspasos','traspaso_items','conteos','conteo_items','stock','productos'] loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

alter table public.inventario_series  enable row level security;
alter table public.ajustes_inventario enable row level security;
alter table public.traspasos          enable row level security;
alter table public.traspaso_items     enable row level security;
alter table public.conteos            enable row level security;
alter table public.conteo_items       enable row level security;

-- Se leen con el módulo Inventario (su sucursal; los socios, todas). Los cambios van por las funciones.
drop policy if exists ser_leer on public.inventario_series;
create policy ser_leer on public.inventario_series for select to authenticated
  using (public.puede('inventario') and (public.es_socio() or sucursal_id = public.mi_sucursal()));
drop policy if exists aj_leer on public.ajustes_inventario;
create policy aj_leer on public.ajustes_inventario for select to authenticated
  using (public.puede('inventario') and public.puede_sucursal(sucursal_id));
drop policy if exists tr_leer on public.traspasos;
create policy tr_leer on public.traspasos for select to authenticated
  using (public.puede('inventario') and (public.es_socio() or origen_id = public.mi_sucursal() or destino_id = public.mi_sucursal()));
drop policy if exists tri_leer on public.traspaso_items;
create policy tri_leer on public.traspaso_items for select to authenticated
  using (exists (select 1 from public.traspasos t where t.id = traspaso_id and public.puede('inventario')
                  and (public.es_socio() or t.origen_id = public.mi_sucursal() or t.destino_id = public.mi_sucursal())));
drop policy if exists con_leer on public.conteos;
create policy con_leer on public.conteos for select to authenticated
  using (public.puede('inventario') and public.puede_sucursal(sucursal_id));
drop policy if exists coni_leer on public.conteo_items;
create policy coni_leer on public.conteo_items for select to authenticated
  using (exists (select 1 from public.conteos c where c.id = conteo_id and public.puede('inventario') and public.puede_sucursal(c.sucursal_id)));

-- Fin de la fase 5
