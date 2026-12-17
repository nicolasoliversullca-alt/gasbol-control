-- =====================================================================
--  APP DE CONTROL GASBOL S.R.L. — INSTALACIÓN FASE 1
--  Pegar COMPLETO, UNA sola vez, en Supabase → SQL Editor → Run.
--  Crea: configuración, listas, sucursales, usuarios y roles, clientes,
--  vehículos y sus cilindros, servicios, productos, stock, auditoría, permisos (RLS)
--  y el espacio de archivos "comprobantes".
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. PERMISOS DE LA APP SOBRE LA BASE
--    Los proyectos nuevos de Supabase pueden venir sin estos permisos
--    (la app no podría leer ninguna tabla). Quién ve qué fila lo siguen
--    decidiendo las reglas RLS de más abajo. Lo que este archivo quita
--    más adelante (funciones internas) se vuelve a quitar al ejecutarse.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 1. CONFIGURACIÓN GENERAL (una sola fila)
-- ---------------------------------------------------------------------
create table if not exists public.configuracion (
  id                  int primary key default 1 check (id = 1),
  limite_compra_doble numeric(12,2) not null default 3000,  -- Bs: desde aquí la compra necesita a los 2 socios
  fondo_minimo        numeric(12,2) not null default 5000,  -- Bs: alerta de semana corta de dinero
  dias_aviso          int           not null default 10,    -- días antes del vencimiento para avisar
  hora_cierre         time          not null default '19:00',
  plantilla_whatsapp  text not null default
    'Hola {nombre}, le saludamos de GasBol S.R.L. Le recordamos que su vehículo con placa {placa} tiene su {servicio} el {fecha}. ¿Le agendamos una hora?',
  actualizado         timestamptz   not null default now()
);
insert into public.configuracion (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. SUCURSALES
-- ---------------------------------------------------------------------
create table if not exists public.sucursales (
  id                 uuid primary key default gen_random_uuid(),
  nombre             text not null unique,
  direccion          text,
  tope_caja_chica    numeric(12,2) not null default 500,
  dias_trabajo_mes   int not null default 26,
  costo_hora_mo      numeric(10,2) not null default 0,   -- Bs por hora de mano de obra
  socio_responsable  uuid references auth.users(id),
  activa             boolean not null default true,
  creado             timestamptz not null default now()
);
insert into public.sucursales (nombre, direccion) values
  ('Mutualista', 'Av. Mutualista'),
  ('Satélite Norte', 'Satélite Norte')
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------------
-- 3. PERFILES DE USUARIO Y ROLES
--    socio | secretaria | tecnico | ayudante
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text,
  nombre        text,
  telefono      text,
  rol           text not null default 'ayudante'
                check (rol in ('socio','secretaria','tecnico','ayudante')),
  sucursal_id   uuid references public.sucursales(id),
  activo        boolean not null default true,
  es_principal  boolean not null default false,   -- administrador principal (primer usuario: Delfo)
  permisos      jsonb not null default '{}'::jsonb, -- módulos que ve / modifica: {"vehiculos":"editar","caja":"ver",…}
  creado        timestamptz not null default now()
);
alter table public.profiles add column if not exists permisos jsonb not null default '{}'::jsonb;

-- Funciones de ayuda para los permisos (evitan bucles en RLS)
create or replace function public.mi_rol() returns text
language sql stable security definer set search_path = public as $$
  select rol from public.profiles where id = auth.uid() and activo
$$;

create or replace function public.mi_sucursal() returns uuid
language sql stable security definer set search_path = public as $$
  select sucursal_id from public.profiles where id = auth.uid() and activo
$$;

create or replace function public.es_socio() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() = 'socio', false)
$$;

create or replace function public.es_oficina() returns boolean   -- socio o secretaria
language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('socio','secretaria'), false)
$$;

create or replace function public.puede_sucursal(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_socio() or (s is not null and s = public.mi_sucursal())
$$;

-- ---------------------------------------------------------------------
-- PERMISOS POR MÓDULO (cada usuario: sin acceso / ver / editar)
-- Módulos asignables: vehiculos, ordenes, caja, seguimiento, alertas,
-- programa, inventario, compras, gastos_fijos, personal, metas, reportes.
-- Los socios tienen todo. Usuarios, Configuración y Auditoría son solo
-- de socios y no se asignan.
-- ---------------------------------------------------------------------
create or replace function public.permisos_por_rol(r text) returns jsonb
language sql immutable as $$
  select case r
    when 'secretaria' then '{"vehiculos":"editar","ordenes":"editar","caja":"editar","seguimiento":"editar","alertas":"ver","programa":"editar","inventario":"ver"}'::jsonb
    when 'tecnico'    then '{"ordenes":"editar"}'::jsonb
    when 'ayudante'   then '{"ordenes":"editar"}'::jsonb
    else '{}'::jsonb
  end
$$;

-- ¿El usuario actual puede ver (o editar) este módulo?
create or replace function public.puede(p_modulo text, p_nivel text default 'ver') returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.es_socio() then true
    else coalesce((
      select case when p_nivel = 'editar'
                  then p.permisos->>p_modulo = 'editar'
                  else p.permisos->>p_modulo in ('ver','editar') end
      from public.profiles p
      where p.id = auth.uid() and p.activo and p.sucursal_id is not null
    ), false)
  end
$$;

-- Trigger: al crear un usuario en Authentication se crea su perfil.
-- El PRIMER usuario del sistema queda como socio y administrador principal.
-- Los siguientes entran como "ayudante" sin sucursal (no ven nada hasta
-- que un socio les asigne rol y sucursal).
create or replace function public.crear_perfil_nuevo_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  primero boolean;
begin
  select not exists (select 1 from public.profiles) into primero;
  insert into public.profiles (id, email, nombre, rol, es_principal, permisos)
  values (
    new.id,
    new.email,
    coalesce(nullif(new.raw_user_meta_data->>'nombre',''), split_part(new.email,'@',1)),
    case when primero then 'socio' else 'ayudante' end,
    primero,
    case when primero then '{}'::jsonb else public.permisos_por_rol('ayudante') end
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.crear_perfil_nuevo_usuario();

-- Confirma automáticamente el correo de los usuarios creados por el socio,
-- para que puedan entrar de inmediato.
create or replace function public.auto_confirmar_correo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is null then
    new.email_confirmed_at := now();
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_autoconfirm on auth.users;
create trigger on_auth_user_autoconfirm
  before insert on auth.users
  for each row execute function public.auto_confirmar_correo();

-- Protección: nadie cambia su propio rol, sucursal o estado; solo un socio.
-- Al administrador principal nadie le puede quitar el rol de socio ni desactivarlo.
create or replace function public.proteger_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_socio() then
    if new.rol <> old.rol
       or new.sucursal_id is distinct from old.sucursal_id
       or new.activo <> old.activo
       or new.permisos <> old.permisos then
      raise exception 'Solo un socio puede cambiar el rol, la sucursal, los permisos o el estado de un usuario';
    end if;
  end if;
  -- Si cambia el rol y no se enviaron permisos nuevos, se cargan los sugeridos del rol
  if new.rol <> old.rol and new.permisos = old.permisos then
    new.permisos := public.permisos_por_rol(new.rol);
  end if;
  if new.es_principal <> old.es_principal then
    raise exception 'El administrador principal no se puede cambiar desde la app';
  end if;
  if old.es_principal and (new.rol <> 'socio' or not new.activo) then
    raise exception 'Al administrador principal no se le puede quitar el rol de socio ni desactivar';
  end if;
  new.email := old.email;
  return new;
end $$;

drop trigger if exists trg_proteger_perfil on public.profiles;
create trigger trg_proteger_perfil
  before update on public.profiles
  for each row execute function public.proteger_perfil();

-- Usuarios que ya existían sin permisos: se les cargan los sugeridos de su rol
update public.profiles set permisos = public.permisos_por_rol(rol)
where permisos = '{}'::jsonb and rol <> 'socio';

-- ---------------------------------------------------------------------
-- 4. LISTAS (se registran antes y se eligen en los formularios)
--    origen = Cómo nos conoció · tipo_cliente · tipo_kit · tamano_cilindro
--    Los socios las administran en Configuración → Listas.
-- ---------------------------------------------------------------------
create table if not exists public.catalogos (
  id      uuid primary key default gen_random_uuid(),
  tipo    text not null check (tipo in ('origen','tipo_cliente','tipo_kit','tamano_cilindro')),
  valor   text not null,
  orden   int not null default 0,
  activo  boolean not null default true,
  unique (tipo, valor)
);
insert into public.catalogos (tipo, valor, orden) values
  ('origen','Facebook/Instagram',1), ('origen','WhatsApp',2), ('origen','Referido por cliente',3),
  ('origen','Programa del gobierno',4), ('origen','Pasaba por el taller',5), ('origen','Otro',6),
  ('tipo_cliente','Taxi',1), ('tipo_cliente','Trufi',2), ('tipo_cliente','Particular',3), ('tipo_cliente','Flota',4),
  ('tipo_kit','3.ª generación',1), ('tipo_kit','4.ª generación',2), ('tipo_kit','5.ª generación',3),
  ('tamano_cilindro','30 litros',1), ('tamano_cilindro','40 litros',2), ('tamano_cilindro','50 litros',3),
  ('tamano_cilindro','60 litros',4), ('tamano_cilindro','70 litros',5), ('tamano_cilindro','80 litros',6),
  ('tamano_cilindro','100 litros',7)
on conflict (tipo, valor) do nothing;

-- Revisa que un valor exista (y esté activo) en su lista
create or replace function public.validar_catalogo(p_tipo text, p_valor text, p_nombre text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(btrim(p_valor),'') <> '' and not exists (
    select 1 from public.catalogos where tipo = p_tipo and valor = p_valor and activo
  ) then
    raise exception '"%" no está en la lista de %. Agrégalo en Configuración → Listas.', p_valor, p_nombre;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. CLIENTES Y VEHÍCULOS
-- ---------------------------------------------------------------------
create table if not exists public.clientes (
  id                uuid primary key default gen_random_uuid(),
  nombre            text not null,
  whatsapp          text not null,
  origen            text,
  tipo              text,
  observaciones     text,
  anulado           boolean not null default false,
  motivo_anulacion  text,
  creado_por        uuid default auth.uid() references auth.users(id),
  creado            timestamptz not null default now()
);
create index if not exists idx_clientes_whatsapp on public.clientes(whatsapp);
create index if not exists idx_clientes_nombre on public.clientes(lower(nombre));

create table if not exists public.servicios (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null unique,
  precio_base    numeric(12,2) not null default 0,
  minutos_mo     int not null default 0,          -- minutos de mano de obra
  meses_proximo  int not null default 0,          -- meses hasta el próximo servicio (0 = no aplica)
  actualiza      text not null default 'ninguno'
                 check (actualiza in ('conversion','mantenimiento','recalificacion','ninguno')),
  activo         boolean not null default true,
  orden          int not null default 0
);
insert into public.servicios (nombre, meses_proximo, actualiza, minutos_mo, orden) values
  ('Conversión a GNV',                6, 'conversion',     480, 1),
  ('Mantenimiento',                   6, 'mantenimiento',   60, 2),
  ('Recalificación de cilindro',     60, 'recalificacion', 120, 3),
  ('Regulado y calibración',          0, 'ninguno',         45, 4),
  ('Venta de equipo',                 0, 'ninguno',          0, 5),
  ('Venta de cilindro',               0, 'ninguno',          0, 6),
  ('Venta de accesorio',              0, 'ninguno',          0, 7)
on conflict (nombre) do nothing;

create table if not exists public.vehiculos (
  id                    uuid primary key default gen_random_uuid(),
  cliente_id            uuid not null references public.clientes(id),
  placa                 text not null unique,
  marca                 text,
  modelo                text,
  tipo_kit              text,
  tamano_cilindro       text,
  nro_cilindro          text,
  fecha_conversion      date,
  ult_mantenimiento     date,
  ult_recalificacion    date,
  prox_mantenimiento    date,
  prox_recalificacion   date,
  sucursal_id           uuid references public.sucursales(id),   -- sucursal habitual
  observaciones         text,
  anulado               boolean not null default false,
  motivo_anulacion      text,
  creado_por            uuid default auth.uid() references auth.users(id),
  creado                timestamptz not null default now()
);
create index if not exists idx_vehiculos_cliente on public.vehiculos(cliente_id);

-- Si ya habías instalado la versión anterior: se quitan las listas fijas
-- y se agrega el tamaño de cilindro (no pasa nada si ya estaba así)
alter table public.clientes  drop constraint if exists clientes_tipo_check;
alter table public.vehiculos drop constraint if exists vehiculos_tipo_kit_check;
alter table public.vehiculos add column if not exists tamano_cilindro text;

-- Normaliza WhatsApp (solo números, agrega 591 si tiene 8 dígitos)
create or replace function public.normalizar_whatsapp(t text) returns text
language sql immutable as $$
  select case
    when length(regexp_replace(coalesce(t,''), '\D', '', 'g')) = 8
      then '591' || regexp_replace(t, '\D', '', 'g')
    else regexp_replace(coalesce(t,''), '\D', '', 'g')
  end
$$;

create or replace function public.normalizar_placa(t text) returns text
language sql immutable as $$
  select upper(regexp_replace(coalesce(t,''), '[^A-Za-z0-9]', '', 'g'))
$$;

create or replace function public.trg_clientes_normalizar() returns trigger
language plpgsql as $$
begin
  new.whatsapp := public.normalizar_whatsapp(new.whatsapp);
  new.nombre := btrim(new.nombre);
  if tg_op = 'INSERT' or new.origen is distinct from old.origen then
    perform public.validar_catalogo('origen', new.origen, '"Cómo nos conoció"');
  end if;
  if tg_op = 'INSERT' or new.tipo is distinct from old.tipo then
    perform public.validar_catalogo('tipo_cliente', new.tipo, 'tipos de cliente');
  end if;
  if tg_op = 'UPDATE' and new.anulado <> old.anulado then
    if not public.es_socio() and auth.uid() is not null then
      raise exception 'Solo un socio puede anular';
    end if;
    if new.anulado and coalesce(btrim(new.motivo_anulacion),'') = '' then
      raise exception 'Para anular hay que escribir el motivo';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_clientes_normalizar on public.clientes;
create trigger trg_clientes_normalizar before insert or update on public.clientes
  for each row execute function public.trg_clientes_normalizar();

-- Normaliza la placa y calcula las fechas de los próximos servicios
create or replace function public.trg_vehiculos_normalizar() returns trigger
language plpgsql as $$
declare
  m_mant int;
begin
  new.placa := public.normalizar_placa(new.placa);
  if new.placa = '' then raise exception 'La placa es obligatoria'; end if;
  if tg_op = 'INSERT' or new.tipo_kit is distinct from old.tipo_kit then
    perform public.validar_catalogo('tipo_kit', new.tipo_kit, 'tipos de kit');
  end if;

  select meses_proximo into m_mant from public.servicios where actualiza = 'mantenimiento' and activo order by orden limit 1;

  -- Próximo mantenimiento: desde el último mantenimiento, o desde la conversión
  if coalesce(m_mant,0) > 0 and coalesce(new.ult_mantenimiento, new.fecha_conversion) is not null then
    new.prox_mantenimiento := (coalesce(new.ult_mantenimiento, new.fecha_conversion) + make_interval(months => m_mant))::date;
  end if;
  -- La recalificación ya NO se calcula aquí: viene de cada cilindro (tabla cilindros).

  if tg_op = 'UPDATE' and new.anulado <> old.anulado then
    if not public.es_socio() and auth.uid() is not null then
      raise exception 'Solo un socio puede anular';
    end if;
    if new.anulado and coalesce(btrim(new.motivo_anulacion),'') = '' then
      raise exception 'Para anular hay que escribir el motivo';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_vehiculos_normalizar on public.vehiculos;
create trigger trg_vehiculos_normalizar before insert or update on public.vehiculos
  for each row execute function public.trg_vehiculos_normalizar();

-- ---------------------------------------------------------------------
-- CILINDROS: un vehículo puede tener uno o varios cilindros,
-- cada uno con su tamaño, número y fecha de recalificación propia.
-- El vehículo guarda la PRÓXIMA recalificación más cercana de sus
-- cilindros activos (para la lista "Por avisar").
-- ---------------------------------------------------------------------
create table if not exists public.cilindros (
  id                   uuid primary key default gen_random_uuid(),
  vehiculo_id          uuid not null references public.vehiculos(id),
  posicion             int not null,                 -- cilindro 1, 2, 3…
  tamano               text,
  nro_serie            text,
  ult_recalificacion   date,
  prox_recalificacion  date,
  activo               boolean not null default true, -- false = retirado (cambio de cilindro, etc.)
  motivo_baja          text,
  creado_por           uuid default auth.uid() references auth.users(id),
  creado               timestamptz not null default now(),
  unique (vehiculo_id, posicion)
);
create index if not exists idx_cilindros_vehiculo on public.cilindros(vehiculo_id);

create or replace function public.trg_cilindros_calcular() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m_recal int; f_conv date;
begin
  if new.posicion is null then
    select coalesce(max(posicion),0) + 1 into new.posicion from public.cilindros where vehiculo_id = new.vehiculo_id;
  end if;
  if tg_op = 'INSERT' or new.tamano is distinct from old.tamano then
    perform public.validar_catalogo('tamano_cilindro', new.tamano, 'tamaños de cilindro');
  end if;
  new.nro_serie := nullif(btrim(new.nro_serie), '');

  -- Próxima recalificación: desde la última recalificación de ESTE cilindro, o desde la conversión del vehículo
  select meses_proximo into m_recal from public.servicios where actualiza = 'recalificacion' and activo order by orden limit 1;
  select fecha_conversion into f_conv from public.vehiculos where id = new.vehiculo_id;
  if coalesce(m_recal,0) > 0 and coalesce(new.ult_recalificacion, f_conv) is not null then
    new.prox_recalificacion := (coalesce(new.ult_recalificacion, f_conv) + make_interval(months => m_recal))::date;
  else
    new.prox_recalificacion := null;
  end if;

  if tg_op = 'UPDATE' and new.activo <> old.activo and not new.activo
     and coalesce(btrim(new.motivo_baja),'') = '' then
    raise exception 'Para retirar un cilindro hay que escribir el motivo';
  end if;
  return new;
end $$;
drop trigger if exists trg_cilindros_calcular on public.cilindros;
create trigger trg_cilindros_calcular before insert or update on public.cilindros
  for each row execute function public.trg_cilindros_calcular();

-- Copia al vehículo la recalificación más próxima de sus cilindros activos
create or replace function public.actualizar_recal_vehiculo(p_vehiculo uuid) returns void
language sql security definer set search_path = public as $$
  update public.vehiculos v set
    prox_recalificacion = (select min(c.prox_recalificacion) from public.cilindros c where c.vehiculo_id = v.id and c.activo),
    ult_recalificacion  = (select min(c.ult_recalificacion)  from public.cilindros c where c.vehiculo_id = v.id and c.activo)
  where v.id = p_vehiculo
    and (v.prox_recalificacion is distinct from (select min(c.prox_recalificacion) from public.cilindros c where c.vehiculo_id = v.id and c.activo)
      or v.ult_recalificacion is distinct from (select min(c.ult_recalificacion) from public.cilindros c where c.vehiculo_id = v.id and c.activo));
$$;

create or replace function public.trg_cilindros_al_vehiculo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.actualizar_recal_vehiculo(new.vehiculo_id);
  return new;
end $$;
drop trigger if exists trg_cilindros_al_vehiculo on public.cilindros;
create trigger trg_cilindros_al_vehiculo after insert or update on public.cilindros
  for each row execute function public.trg_cilindros_al_vehiculo();

-- Si cambia la fecha de conversión del vehículo, se recalculan sus cilindros
create or replace function public.trg_vehiculo_conversion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.fecha_conversion is distinct from old.fecha_conversion then
    update public.cilindros set ult_recalificacion = ult_recalificacion where vehiculo_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_vehiculo_conversion on public.vehiculos;
create trigger trg_vehiculo_conversion after update on public.vehiculos
  for each row execute function public.trg_vehiculo_conversion();

-- Si ya había vehículos cargados con la versión anterior (un solo cilindro),
-- se pasan sus datos como "Cilindro 1". No hace nada si ya existen cilindros.
insert into public.cilindros (vehiculo_id, posicion, tamano, nro_serie, ult_recalificacion)
select v.id, 1, v.tamano_cilindro, v.nro_cilindro, v.ult_recalificacion
from public.vehiculos v
where not exists (select 1 from public.cilindros c where c.vehiculo_id = v.id)
  and (v.tamano_cilindro is not null or v.nro_cilindro is not null
       or v.ult_recalificacion is not null or v.fecha_conversion is not null);

-- ---------------------------------------------------------------------
-- 6. PRODUCTOS Y STOCK POR SUCURSAL
-- ---------------------------------------------------------------------
create table if not exists public.productos (
  id           uuid primary key default gen_random_uuid(),
  codigo       text not null unique,
  nombre       text not null,
  categoria    text,
  costo        numeric(12,2) not null default 0,   -- costo de compra
  precio       numeric(12,2) not null default 0,   -- precio de venta
  lleva_serie  boolean not null default false,     -- cilindros y equipos
  activo       boolean not null default true,
  creado       timestamptz not null default now()
);

create table if not exists public.stock (
  id           uuid primary key default gen_random_uuid(),
  producto_id  uuid not null references public.productos(id),
  sucursal_id  uuid not null references public.sucursales(id),
  cantidad     numeric(12,2) not null default 0,
  minimo       numeric(12,2) not null default 0,
  unique (producto_id, sucursal_id)
);

-- Al crear un producto se crea su fila de stock en cada sucursal
create or replace function public.trg_producto_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.stock (producto_id, sucursal_id)
  select new.id, s.id from public.sucursales s
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists trg_producto_stock on public.productos;
create trigger trg_producto_stock after insert on public.productos
  for each row execute function public.trg_producto_stock();

-- ---------------------------------------------------------------------
-- 7. AUDITORÍA: todo cambio queda registrado con usuario, fecha y hora
-- ---------------------------------------------------------------------
create table if not exists public.auditoria (
  id           bigserial primary key,
  tabla        text not null,
  registro_id  text,
  accion       text not null,
  antes        jsonb,
  despues      jsonb,
  usuario      uuid default auth.uid(),
  fecha        timestamptz not null default now()
);
create index if not exists idx_auditoria_fecha on public.auditoria(fecha desc);

create or replace function public.registrar_auditoria() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.auditoria(tabla, registro_id, accion, despues)
    values (tg_table_name, (to_jsonb(new)->>'id'), 'crear', to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    if to_jsonb(new) = to_jsonb(old) then return new; end if;
    insert into public.auditoria(tabla, registro_id, accion, antes, despues)
    values (tg_table_name, (to_jsonb(new)->>'id'),
            case when (to_jsonb(new)->>'anulado') = 'true' and (to_jsonb(old)->>'anulado') = 'false'
                 then 'anular' else 'modificar' end,
            to_jsonb(old), to_jsonb(new));
    return new;
  else
    insert into public.auditoria(tabla, registro_id, accion, antes)
    values (tg_table_name, (to_jsonb(old)->>'id'), 'borrar', to_jsonb(old));
    return old;
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['configuracion','catalogos','sucursales','profiles','clientes','vehiculos','cilindros','servicios','productos','stock']
  loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 8. IMPORTAR CLIENTES Y VEHÍCULOS DESDE LA PLANTILLA EXCEL
--    Recibe una lista de filas; si la placa ya existe, actualiza.
-- ---------------------------------------------------------------------
create or replace function public.importar_clientes(filas jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  f jsonb;
  v_cliente uuid;
  v_wa text;
  v_placa text;
  v_suc uuid;
  v_vehiculo uuid;
  v_pos int;
  creados int := 0; actualizados int := 0; errores jsonb := '[]'::jsonb;
  n int := 0;
begin
  if not public.puede('vehiculos','editar') then
    raise exception 'Tu usuario no tiene permiso para modificar Clientes y vehículos';
  end if;

  for f in select * from jsonb_array_elements(filas) loop
    n := n + 1;
    begin
      v_wa := public.normalizar_whatsapp(f->>'whatsapp');
      v_placa := public.normalizar_placa(f->>'placa');
      if coalesce(btrim(f->>'nombre'),'') = '' or v_wa = '' or v_placa = '' then
        raise exception 'Faltan nombre, WhatsApp o placa';
      end if;

      select id into v_suc from public.sucursales where nombre = f->>'sucursal' limit 1;

      -- Cliente: se busca por WhatsApp; si no existe, se crea
      select id into v_cliente from public.clientes where whatsapp = v_wa and not anulado limit 1;
      if v_cliente is null then
        insert into public.clientes (nombre, whatsapp, origen, tipo)
        values (btrim(f->>'nombre'), v_wa, nullif(f->>'origen',''), nullif(f->>'tipo',''))
        returning id into v_cliente;
      else
        update public.clientes set
          nombre = btrim(f->>'nombre'),
          origen = coalesce(nullif(f->>'origen',''), origen),
          tipo   = coalesce(nullif(f->>'tipo',''), tipo)
        where id = v_cliente;
      end if;

      if exists (select 1 from public.vehiculos where placa = v_placa) then
        update public.vehiculos set
          cliente_id         = v_cliente,
          tipo_kit           = coalesce(nullif(f->>'tipo_kit',''), tipo_kit),
          fecha_conversion   = coalesce(nullif(f->>'fecha_conversion','')::date, fecha_conversion),
          ult_mantenimiento  = coalesce(nullif(f->>'ult_mantenimiento','')::date, ult_mantenimiento),
          sucursal_id        = coalesce(v_suc, sucursal_id),
          observaciones      = coalesce(nullif(f->>'observaciones',''), observaciones)
        where placa = v_placa
        returning id into v_vehiculo;
        actualizados := actualizados + 1;
      else
        insert into public.vehiculos (cliente_id, placa, tipo_kit, fecha_conversion, ult_mantenimiento, sucursal_id, observaciones)
        values (v_cliente, v_placa, nullif(f->>'tipo_kit',''),
          nullif(f->>'fecha_conversion','')::date, nullif(f->>'ult_mantenimiento','')::date,
          v_suc, nullif(f->>'observaciones',''))
        returning id into v_vehiculo;
        creados := creados + 1;
      end if;

      -- Cilindro 1 y Cilindro 2 (si la fila trae datos de ese cilindro)
      for v_pos in 1..2 loop
        if coalesce(f->>('cil'||v_pos||'_tamano'),'') <> '' or coalesce(f->>('cil'||v_pos||'_nro'),'') <> ''
           or coalesce(f->>('cil'||v_pos||'_ult'),'') <> '' then
          if exists (select 1 from public.cilindros where vehiculo_id = v_vehiculo and posicion = v_pos) then
            update public.cilindros set
              tamano             = coalesce(nullif(f->>('cil'||v_pos||'_tamano'),''), tamano),
              nro_serie          = coalesce(nullif(f->>('cil'||v_pos||'_nro'),''), nro_serie),
              ult_recalificacion = coalesce(nullif(f->>('cil'||v_pos||'_ult'),'')::date, ult_recalificacion)
            where vehiculo_id = v_vehiculo and posicion = v_pos;
          else
            insert into public.cilindros (vehiculo_id, posicion, tamano, nro_serie, ult_recalificacion)
            values (v_vehiculo, v_pos, nullif(f->>('cil'||v_pos||'_tamano'),''),
                    nullif(f->>('cil'||v_pos||'_nro'),''), nullif(f->>('cil'||v_pos||'_ult'),'')::date);
          end if;
        end if;
      end loop;
    exception when others then
      errores := errores || jsonb_build_object('fila', coalesce((f->>'fila')::int, n), 'placa', f->>'placa', 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('creados', creados, 'actualizados', actualizados, 'errores', errores);
end $$;

-- ---------------------------------------------------------------------
-- 9. PERMISOS (ROW LEVEL SECURITY)
--    No hay políticas de borrado: en esta app NADA se borra, se anula.
-- ---------------------------------------------------------------------
alter table public.configuracion enable row level security;
alter table public.catalogos     enable row level security;
alter table public.sucursales    enable row level security;
alter table public.profiles      enable row level security;
alter table public.clientes      enable row level security;
alter table public.vehiculos     enable row level security;
alter table public.cilindros     enable row level security;
alter table public.servicios     enable row level security;
alter table public.productos     enable row level security;
alter table public.stock         enable row level security;
alter table public.auditoria     enable row level security;

-- Configuración: todos los usuarios activos la leen; solo socios la cambian
drop policy if exists cfg_leer on public.configuracion;
create policy cfg_leer on public.configuracion for select to authenticated using (public.mi_rol() is not null);
drop policy if exists cfg_editar on public.configuracion;
create policy cfg_editar on public.configuracion for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Listas: todos los usuarios activos las leen; solo socios las cambian
drop policy if exists cat_leer on public.catalogos;
create policy cat_leer on public.catalogos for select to authenticated using (public.mi_rol() is not null);
drop policy if exists cat_crear on public.catalogos;
create policy cat_crear on public.catalogos for insert to authenticated with check (public.es_socio());
drop policy if exists cat_editar on public.catalogos;
create policy cat_editar on public.catalogos for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Sucursales
drop policy if exists suc_leer on public.sucursales;
create policy suc_leer on public.sucursales for select to authenticated using (public.mi_rol() is not null);
drop policy if exists suc_crear on public.sucursales;
create policy suc_crear on public.sucursales for insert to authenticated with check (public.es_socio());
drop policy if exists suc_editar on public.sucursales;
create policy suc_editar on public.sucursales for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Perfiles: cada uno ve el suyo; socios ven todos; los de una sucursal ven a sus compañeros
drop policy if exists prof_leer on public.profiles;
create policy prof_leer on public.profiles for select to authenticated using (
  id = auth.uid() or public.es_socio()
  or (sucursal_id is not null and sucursal_id = public.mi_sucursal())
);
drop policy if exists prof_editar on public.profiles;
create policy prof_editar on public.profiles for update to authenticated
  using (id = auth.uid() or public.es_socio())
  with check (id = auth.uid() or public.es_socio());

-- Clientes, vehículos y cilindros: compartidos entre sucursales (historial completo).
-- Ver o modificar según el permiso del módulo "vehiculos".
drop policy if exists cli_leer on public.clientes;
create policy cli_leer on public.clientes for select to authenticated using (public.puede('vehiculos'));
drop policy if exists cli_crear on public.clientes;
create policy cli_crear on public.clientes for insert to authenticated with check (public.puede('vehiculos','editar'));
drop policy if exists cli_editar on public.clientes;
create policy cli_editar on public.clientes for update to authenticated using (public.puede('vehiculos','editar')) with check (public.puede('vehiculos','editar'));

drop policy if exists veh_leer on public.vehiculos;
create policy veh_leer on public.vehiculos for select to authenticated using (public.puede('vehiculos'));
drop policy if exists veh_crear on public.vehiculos;
create policy veh_crear on public.vehiculos for insert to authenticated with check (public.puede('vehiculos','editar'));
drop policy if exists veh_editar on public.vehiculos;
create policy veh_editar on public.vehiculos for update to authenticated using (public.puede('vehiculos','editar')) with check (public.puede('vehiculos','editar'));

drop policy if exists cil_leer on public.cilindros;
create policy cil_leer on public.cilindros for select to authenticated using (public.puede('vehiculos'));
drop policy if exists cil_crear on public.cilindros;
create policy cil_crear on public.cilindros for insert to authenticated with check (public.puede('vehiculos','editar'));
drop policy if exists cil_editar on public.cilindros;
create policy cil_editar on public.cilindros for update to authenticated using (public.puede('vehiculos','editar')) with check (public.puede('vehiculos','editar'));

-- Servicios: todos leen; solo socios cambian precios, minutos y meses
drop policy if exists serv_leer on public.servicios;
create policy serv_leer on public.servicios for select to authenticated using (public.mi_rol() is not null);
drop policy if exists serv_crear on public.servicios;
create policy serv_crear on public.servicios for insert to authenticated with check (public.es_socio());
drop policy if exists serv_editar on public.servicios;
create policy serv_editar on public.servicios for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Productos: los que tienen permiso de Inventario los ven; solo socios cambian precios y costos.
-- (En la Fase 2 el técnico tendrá una vista de productos SIN costos.)
drop policy if exists prod_leer on public.productos;
create policy prod_leer on public.productos for select to authenticated using (public.puede('inventario'));
drop policy if exists prod_crear on public.productos;
create policy prod_crear on public.productos for insert to authenticated with check (public.es_socio());
drop policy if exists prod_editar on public.productos;
create policy prod_editar on public.productos for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Stock: cada uno ve el de su sucursal (socios ven ambas); solo socios ajustan
drop policy if exists stock_leer on public.stock;
create policy stock_leer on public.stock for select to authenticated using (public.puede('inventario') and public.puede_sucursal(sucursal_id));
drop policy if exists stock_editar on public.stock;
create policy stock_editar on public.stock for update to authenticated using (public.es_socio()) with check (public.es_socio());

-- Auditoría: solo socios la leen; nadie la escribe a mano
drop policy if exists aud_leer on public.auditoria;
create policy aud_leer on public.auditoria for select to authenticated using (public.es_socio());

-- ---------------------------------------------------------------------
-- 10. ESPACIO DE ARCHIVOS "comprobantes" (fotos de caja chica y
--    documentos del programa). Privado.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('comprobantes', 'comprobantes', false)
on conflict (id) do nothing;

drop policy if exists comprobantes_leer on storage.objects;
create policy comprobantes_leer on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and (public.puede('caja') or public.puede('programa') or public.puede('compras')));
drop policy if exists comprobantes_subir on storage.objects;
create policy comprobantes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'comprobantes' and (public.puede('caja','editar') or public.puede('programa','editar') or public.puede('compras','editar')));

-- =====================================================================
-- FIN. Si ves "Success. No rows returned", la instalación está lista.
-- =====================================================================
