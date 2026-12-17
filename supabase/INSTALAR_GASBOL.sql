-- =====================================================================
--  GasBol · Control  —  INSTALACIÓN COMPLETA DE LA BASE DE DATOS
--  Un solo archivo: se pega UNA vez en Supabase → SQL Editor → Run.
-- =====================================================================
--
--  ✏️  ANTES DE EJECUTAR: escribe abajo, entre las comillas simples,
--      el correo, la contraseña y el nombre del ADMINISTRADOR (el socio
--      principal). Solo cambia lo que está entre ' '.
--
--      · La contraseña debe tener al menos 8 caracteres.
--      · Al entrar la primera vez, la app te pedirá cambiarla por una
--        nueva (así la que quedó escrita aquí deja de servir).
--      · Los demás usuarios (socio, secretarias, técnicos) se crean
--        DESDE LA APP: Administración → Usuarios → Crear usuario.
--
--  Si se vuelve a ejecutar (por ejemplo, para una actualización), no
--  borra nada ni crea otro administrador.
-- =====================================================================

select set_config('gasbol.admin_correo', 'ESCRIBE_AQUI_TU_CORREO@gmail.com', false);
select set_config('gasbol.admin_clave',  'ESCRIBE_AQUI_TU_CONTRASEÑA',      false);
select set_config('gasbol.admin_nombre', 'Administrador',                   false);

-- (no cambies nada debajo de esta línea)
-- ---------------------------------------------------------------------
do $$
declare hay_admin boolean := false;
begin
  -- si todavía no hay administrador, los datos de arriba son obligatorios
  if to_regclass('public.profiles') is not null then
    execute 'select exists (select 1 from public.profiles where es_principal)' into hay_admin;
  end if;
  if not hay_admin then
    if current_setting('gasbol.admin_correo', true) like 'ESCRIBE_AQUI%' or coalesce(current_setting('gasbol.admin_correo', true), '') !~ '@' then
      raise exception 'ANTES DE EJECUTAR: escribe arriba, al principio del archivo, el correo del administrador.';
    end if;
    if current_setting('gasbol.admin_clave', true) like 'ESCRIBE_AQUI%' or char_length(coalesce(current_setting('gasbol.admin_clave', true), '')) < 8 then
      raise exception 'ANTES DE EJECUTAR: escribe arriba, al principio del archivo, una contraseña de al menos 8 caracteres.';
    end if;
  end if;
end $$;


-- #####################################################################
-- ###  01_instalacion_fase1.sql
-- #####################################################################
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


-- #####################################################################
-- ###  02_fase2.sql
-- #####################################################################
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


-- #####################################################################
-- ###  03_fase3.sql
-- #####################################################################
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


-- #####################################################################
-- ###  04_fase4.sql
-- #####################################################################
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


-- #####################################################################
-- ###  05_fase5.sql
-- #####################################################################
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


-- #####################################################################
-- ###  06_fase6.sql
-- #####################################################################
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


-- #####################################################################
-- ###  07_finanzas.sql
-- #####################################################################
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


-- #####################################################################
-- ###  08_identidad.sql
-- #####################################################################
-- =====================================================================
-- APP DE CONTROL GASBOL · IDENTIDAD CORPORATIVA (archivo 08)
-- Datos de la empresa, logotipos, colores corporativos, fondo corporativo
-- y fondo personal de cada usuario.
--
-- Se pega en Supabase → SQL Editor DESPUÉS de los archivos 01 al 07.
-- Se puede volver a ejecutar sin perder datos. Todo cambio queda en la auditoría.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. DATOS DE LA EMPRESA (una sola fila)
-- ---------------------------------------------------------------------
create table if not exists public.empresa (
  id               int primary key default 1 check (id = 1),
  nombre           text not null default 'GasBol S.R.L.',
  razon_social     text,
  nit              text,
  direccion        text,
  telefono         text,
  correo           text,
  lema             text,
  otros            jsonb not null default '[]'::jsonb,   -- [{"etiqueta":"Licencia","valor":"..."}]
  logo_principal   text,      -- ruta en el espacio "identidad"
  logo_horizontal  text,
  logo_oscuro      text,      -- versión para fondos oscuros (menú)
  fondo            text,      -- fondo de pantalla corporativo
  fondo_ajuste     text not null default 'cover' check (fondo_ajuste in ('cover','contain','auto')),
  fondo_posicion   text not null default 'center' check (fondo_posicion in ('center','top','bottom','left','right')),
  actualizado      timestamptz not null default now(),
  actualizado_por  uuid references auth.users(id)
);
insert into public.empresa (id, nombre, razon_social, lema)
values (1, 'GasBol', 'GasBol S.R.L.', 'Conversión y mantenimiento GNV')
on conflict (id) do nothing;

create or replace function public.trg_empresa() returns trigger
language plpgsql as $$
begin
  new.id := 1; new.actualizado := now(); new.actualizado_por := auth.uid();
  if coalesce(btrim(new.nombre), '') = '' then raise exception 'Escribe el nombre de la empresa'; end if;
  if jsonb_typeof(new.otros) <> 'array' then raise exception 'Datos adicionales no válidos'; end if;
  return new;
end $$;
drop trigger if exists trg_empresa on public.empresa;
create trigger trg_empresa before insert or update on public.empresa
  for each row execute function public.trg_empresa();

-- ---------------------------------------------------------------------
-- 2. COLORES CORPORATIVOS (tantos como se necesiten)
--    uso: dónde se aplica el color en la app (un uso por color; puede no tener uso)
-- ---------------------------------------------------------------------
create table if not exists public.colores_corporativos (
  id      uuid primary key default gen_random_uuid(),
  nombre  text not null,
  hex     text not null check (hex ~* '^#[0-9a-f]{6}$'),
  uso     text check (uso in ('principal','secundario','menu','encabezados','iconos','bordes','destacado','exito','aviso','peligro','grafico')),
  orden   int not null default 0,
  creado  timestamptz not null default now()
);
create unique index if not exists colores_uso_unico on public.colores_corporativos (uso) where uso is not null and uso <> 'grafico';

create or replace function public.trg_colores() returns trigger
language plpgsql as $$
begin
  new.hex := lower(btrim(new.hex));
  if new.hex !~ '^#[0-9a-f]{6}$' then raise exception 'El código del color debe ser como #C8102E'; end if;
  if coalesce(btrim(new.nombre), '') = '' then raise exception 'Ponle un nombre al color'; end if;
  if new.uso is not null and new.uso <> 'grafico' and exists (select 1 from public.colores_corporativos where uso = new.uso and id <> new.id) then
    raise exception 'Ya hay otro color para ese uso: primero cámbiale el uso al otro color';
  end if;
  return new;
end $$;
drop trigger if exists trg_colores on public.colores_corporativos;
create trigger trg_colores before insert or update on public.colores_corporativos
  for each row execute function public.trg_colores();

-- Colores iniciales de GasBol (se pueden cambiar o borrar)
insert into public.colores_corporativos (nombre, hex, uso, orden)
select * from (values
  ('Rojo GasBol', '#c8102e', 'principal', 1),
  ('Negro', '#111111', 'menu', 2),
  ('Gris oscuro', '#2b2b2b', 'secundario', 3),
  ('Verde', '#1e7d32', 'exito', 4),
  ('Ámbar', '#b26a00', 'aviso', 5),
  ('Rojo oscuro', '#9e0c24', 'peligro', 6),
  ('Azul gráfico', '#2f6db5', 'grafico', 7)
) v(nombre, hex, uso, orden)
where not exists (select 1 from public.colores_corporativos);

-- ---------------------------------------------------------------------
-- 3. FONDO PERSONAL DE CADA USUARIO
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists fondo_personal text;
alter table public.profiles add column if not exists fondo_ajuste text not null default 'cover';
alter table public.profiles drop constraint if exists profiles_fondo_ajuste_check;
alter table public.profiles add constraint profiles_fondo_ajuste_check check (fondo_ajuste in ('cover','contain','auto'));
alter table public.profiles add column if not exists bienvenida_vista boolean not null default false;

-- El usuario guarda su propio fondo (solo el suyo; no toca nada de la empresa)
create or replace function public.guardar_mi_fondo(p_ruta text, p_ajuste text default 'cover') returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if p_ruta is not null and p_ruta not like 'usuarios/' || auth.uid()::text || '/%' then
    raise exception 'La imagen no es tuya';
  end if;
  if coalesce(p_ajuste, 'cover') not in ('cover','contain','auto') then raise exception 'Ajuste no válido'; end if;
  update public.profiles set fondo_personal = p_ruta, fondo_ajuste = coalesce(p_ajuste, 'cover'), bienvenida_vista = true
   where id = auth.uid();
end $$;

create or replace function public.marcar_bienvenida() returns void
language sql security definer set search_path = public as $$
  update public.profiles set bienvenida_vista = true where id = auth.uid()
$$;

-- El socio puede devolver a un usuario al fondo corporativo
create or replace function public.restablecer_fondo(p_usuario uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo un socio puede restablecer el fondo de otro usuario'; end if;
  update public.profiles set fondo_personal = null, fondo_ajuste = 'cover' where id = p_usuario;
end $$;

-- ---------------------------------------------------------------------
-- 4. ESPACIO DE ARCHIVOS "identidad" (público: el logo se ve también en la
--    pantalla de ingreso). Solo imágenes PNG, JPG y SVG, hasta 5 MB.
--    empresa/...          → solo socios suben
--    usuarios/<id>/...    → cada usuario sube solo en su carpeta
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('identidad', 'identidad', true)
on conflict (id) do update set public = true;
do $$ begin
  -- límites del espacio (las versiones nuevas de Supabase los tienen)
  execute $q$update storage.buckets set file_size_limit = 5242880,
            allowed_mime_types = array['image/png','image/jpeg','image/svg+xml'] where id = 'identidad'$q$;
exception when undefined_column then null;
end $$;

drop policy if exists identidad_leer on storage.objects;
create policy identidad_leer on storage.objects for select to anon, authenticated
  using (bucket_id = 'identidad');
drop policy if exists identidad_empresa on storage.objects;
create policy identidad_empresa on storage.objects for insert to authenticated
  with check (bucket_id = 'identidad' and name like 'empresa/%' and public.es_socio());
drop policy if exists identidad_usuario on storage.objects;
create policy identidad_usuario on storage.objects for insert to authenticated
  with check (bucket_id = 'identidad' and name like 'usuarios/' || auth.uid()::text || '/%');

-- ---------------------------------------------------------------------
-- 5. SEGURIDAD (RLS) Y AUDITORÍA
--    Cualquiera (incluso antes de entrar) puede LEER el nombre, logos,
--    colores y fondo: se usan en la pantalla de ingreso.
--    Solo los socios los CAMBIAN.
-- ---------------------------------------------------------------------
alter table public.empresa enable row level security;
alter table public.colores_corporativos enable row level security;

drop policy if exists emp_leer on public.empresa;
create policy emp_leer on public.empresa for select to anon, authenticated using (true);
drop policy if exists emp_editar on public.empresa;
create policy emp_editar on public.empresa for update to authenticated using (public.es_socio()) with check (public.es_socio());

drop policy if exists col_leer on public.colores_corporativos;
create policy col_leer on public.colores_corporativos for select to anon, authenticated using (true);
drop policy if exists col_crear on public.colores_corporativos;
create policy col_crear on public.colores_corporativos for insert to authenticated with check (public.es_socio());
drop policy if exists col_editar on public.colores_corporativos;
create policy col_editar on public.colores_corporativos for update to authenticated using (public.es_socio()) with check (public.es_socio());
drop policy if exists col_borrar on public.colores_corporativos;
create policy col_borrar on public.colores_corporativos for delete to authenticated using (public.es_socio());

grant select on public.empresa, public.colores_corporativos to anon;

do $$
declare t text;
begin
  foreach t in array array['empresa','colores_corporativos'] loop
    execute format('drop trigger if exists trg_auditoria on public.%I', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                    for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

-- Fin del archivo 08


-- #####################################################################
-- ###  09_usuarios_claves.sql
-- #####################################################################
-- =====================================================================
-- APP DE CONTROL GASBOL · USUARIOS Y CONTRASEÑAS (archivo 09)
-- Contraseña temporal al crear o restablecer, cambio obligatorio en el
-- primer ingreso y solicitudes de "Olvidé mi contraseña".
--
-- Se pega en Supabase → SQL Editor DESPUÉS de los archivos 01 al 08.
-- Se puede volver a ejecutar. No usa claves secretas ni funciones externas:
-- todo pasa por funciones de la base de datos que solo un socio puede usar.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. MARCA DE "DEBE CAMBIAR SU CONTRASEÑA"
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists debe_cambiar_clave boolean not null default false;
alter table public.profiles add column if not exists clave_temporal_en timestamptz;
alter table public.profiles add column if not exists clave_cambiada_en timestamptz;

-- Solo las funciones de este archivo cambian la marca
create or replace function public.trg_profiles_clave() returns trigger
language plpgsql as $$
begin
  if (new.debe_cambiar_clave is distinct from old.debe_cambiar_clave
      or new.clave_temporal_en is distinct from old.clave_temporal_en
      or new.clave_cambiada_en is distinct from old.clave_cambiada_en)
     and coalesce(current_setting('gasbol.clave_interna', true), '0') <> '1' then
    raise exception 'La contraseña se maneja desde Usuarios o desde la pantalla de cambio de contraseña';
  end if;
  return new;
end $$;
drop trigger if exists trg_profiles_clave on public.profiles;
create trigger trg_profiles_clave before update on public.profiles
  for each row execute function public.trg_profiles_clave();

-- Contraseña temporal legible (sin letras que se confunden: 0/O, 1/l/I)
create or replace function public.generar_clave_temporal() returns text
language plpgsql volatile set search_path = public, extensions as $$
declare
  letras text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  numeros text := '23456789';
  b bytea := extensions.gen_random_bytes(12);
  r text := '';
  i int;
begin
  for i in 0..3 loop r := r || substr(letras, (get_byte(b, i) % length(letras)) + 1, 1); end loop;
  r := r || '-';
  for i in 4..7 loop r := r || substr(numeros, (get_byte(b, i) % length(numeros)) + 1, 1); end loop;
  r := r || '-';
  for i in 8..11 loop r := r || substr(letras, (get_byte(b, i) % length(letras)) + 1, 1); end loop;
  return r;   -- ej.: KmTr-4829-pWxe
end $$;
revoke execute on function public.generar_clave_temporal() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. AL CREAR UN USUARIO: el socio lo deja marcado para cambiar la clave
--    (la cuenta se crea desde la app con la contraseña temporal generada)
-- ---------------------------------------------------------------------
create or replace function public.marcar_clave_temporal(p_usuario uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo un socio administra usuarios'; end if;
  perform set_config('gasbol.clave_interna', '1', true);
  update public.profiles set debe_cambiar_clave = true, clave_temporal_en = now() where id = p_usuario;
  perform set_config('gasbol.clave_interna', '0', true);
end $$;

-- ---------------------------------------------------------------------
-- 3. RESTABLECER: el socio genera una nueva contraseña temporal
--    (la devuelve una sola vez para enviarla por correo o WhatsApp)
-- ---------------------------------------------------------------------
create or replace function public.restablecer_clave(p_usuario uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare clave text; pr public.profiles;
begin
  if not public.es_socio() then raise exception 'Solo un socio restablece contraseñas'; end if;
  select * into pr from public.profiles where id = p_usuario;
  if pr.id is null then raise exception 'Usuario no encontrado'; end if;
  if pr.es_principal and p_usuario <> auth.uid() then raise exception 'La contraseña del administrador principal solo la cambia él mismo'; end if;
  clave := public.generar_clave_temporal();
  update auth.users
     set encrypted_password = extensions.crypt(clave, extensions.gen_salt('bf')),
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         updated_at = now()
   where id = p_usuario;
  perform set_config('gasbol.clave_interna', '1', true);
  update public.profiles set debe_cambiar_clave = true, clave_temporal_en = now() where id = p_usuario;
  perform set_config('gasbol.clave_interna', '0', true);
  -- las solicitudes pendientes de esa persona quedan atendidas
  update public.solicitudes_clave set estado = 'atendida', atendida_por = auth.uid(), atendida_en = now()
   where estado = 'pendiente' and (usuario_id = p_usuario or lower(correo) = lower(pr.email));
  insert into public.auditoria (tabla, registro_id, accion, usuario, despues)
  values ('profiles', p_usuario::text, 'restablecer_clave', auth.uid(), jsonb_build_object('usuario', pr.email, 'nota', 'Se generó una contraseña temporal'));
  return clave;
end $$;

-- ---------------------------------------------------------------------
-- 4. PRIMER INGRESO: el usuario cambia su contraseña temporal
-- ---------------------------------------------------------------------
create or replace function public.cambiar_mi_clave(p_nueva text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare actual text;
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if length(coalesce(p_nueva, '')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres'; end if;
  if p_nueva !~ '[A-Za-z]' or p_nueva !~ '[0-9]' then raise exception 'La contraseña debe tener letras y números'; end if;
  select encrypted_password into actual from auth.users where id = auth.uid();
  if actual is not null and actual = extensions.crypt(p_nueva, actual) then
    raise exception 'La nueva contraseña debe ser distinta a la temporal';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_nueva, extensions.gen_salt('bf')), updated_at = now() where id = auth.uid();
  perform set_config('gasbol.clave_interna', '1', true);
  update public.profiles set debe_cambiar_clave = false, clave_cambiada_en = now() where id = auth.uid();
  perform set_config('gasbol.clave_interna', '0', true);
end $$;

-- ---------------------------------------------------------------------
-- 5. "OLVIDÉ MI CONTRASEÑA": deja una solicitud para los socios
--    Se puede pedir sin entrar a la app. No dice si el correo existe
--    (así nadie puede averiguar qué correos tienen cuenta).
-- ---------------------------------------------------------------------
create table if not exists public.solicitudes_clave (
  id            uuid primary key default gen_random_uuid(),
  correo        text not null,
  usuario_id    uuid references public.profiles(id),
  nota          text,
  estado        text not null default 'pendiente' check (estado in ('pendiente','atendida','descartada')),
  creado        timestamptz not null default now(),
  atendida_por  uuid references auth.users(id),
  atendida_en   timestamptz
);

create or replace function public.solicitar_restablecer(p_correo text, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c text := lower(btrim(coalesce(p_correo, ''))); u uuid;
begin
  if c !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(c) > 200 then raise exception 'Escribe un correo válido'; end if;
  -- límites contra abusos: una solicitud pendiente por correo y no más de 30 por hora
  if exists (select 1 from public.solicitudes_clave where lower(correo) = c and estado = 'pendiente') then return; end if;
  if (select count(*) from public.solicitudes_clave where creado > now() - interval '1 hour') >= 30 then return; end if;
  select id into u from public.profiles where lower(email) = c;
  if u is null then return; end if;          -- correo sin cuenta: no se guarda nada, pero no se avisa
  insert into public.solicitudes_clave (correo, usuario_id, nota) values (c, u, left(nullif(btrim(p_nota), ''), 300));
end $$;
grant execute on function public.solicitar_restablecer(text, text) to anon, authenticated;

create or replace function public.descartar_solicitud(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo un socio administra usuarios'; end if;
  update public.solicitudes_clave set estado = 'descartada', atendida_por = auth.uid(), atendida_en = now() where id = p_id and estado = 'pendiente';
end $$;

-- ---------------------------------------------------------------------
-- 6. SEGURIDAD (RLS) Y AUDITORÍA
-- ---------------------------------------------------------------------
alter table public.solicitudes_clave enable row level security;
drop policy if exists sol_leer on public.solicitudes_clave;
create policy sol_leer on public.solicitudes_clave for select to authenticated using (public.es_socio());
-- (sin políticas de escritura: todo pasa por las funciones)

revoke execute on function public.restablecer_clave(uuid) from anon;
revoke execute on function public.marcar_clave_temporal(uuid) from anon;
revoke execute on function public.cambiar_mi_clave(text) from anon;
revoke execute on function public.descartar_solicitud(uuid) from anon;

drop trigger if exists trg_auditoria on public.solicitudes_clave;
create trigger trg_auditoria after insert or update or delete on public.solicitudes_clave
  for each row execute function public.registrar_auditoria();

-- Fin del archivo 09


-- #####################################################################
-- ###  10_respaldos.sql
-- #####################################################################
-- =====================================================================
-- APP DE CONTROL GASBOL · RESPALDOS Y RESTAURACIÓN (archivo 10)
--
-- • Copia nocturna automática en el servidor (23:00 de Bolivia), aunque
--   nadie tenga la app abierta. Se guardan las últimas 30.
-- • La app baja esas copias y las del día como ZIP a una carpeta de la
--   computadora del socio.
-- • Restauración segura: todo o nada (si algo falla, no cambia nada).
--
-- Se pega en Supabase → SQL Editor DESPUÉS de los archivos 01 al 09.
-- Se puede volver a ejecutar. No incluye contraseñas (esas no están en
-- estas tablas) ni archivos temporales.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. TABLAS DEL MÓDULO
-- ---------------------------------------------------------------------
-- Clave secreta para firmar los respaldos (nadie la ve; impide restaurar archivos manipulados)
create table if not exists public.respaldos_clave (
  id     int primary key default 1 check (id = 1),
  clave  text not null
);
insert into public.respaldos_clave (id, clave)
values (1, encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;

-- Copias guardadas en el servidor (nocturnas y antes de restaurar)
create table if not exists public.respaldos_servidor (
  id          uuid primary key default gen_random_uuid(),
  creado      timestamptz not null default now(),
  tipo        text not null check (tipo in ('nocturno','manual','antes_de_restaurar')),
  formato     text not null,
  datos       text not null,         -- JSON exacto del respaldo (se firma tal cual)
  sha256      text not null,
  firma       text not null,
  tamano      bigint not null,
  tablas      jsonb not null,        -- {"ordenes": 120, ...}
  ultimo_cambio timestamptz,
  usuario     uuid
);

-- Historial (se conserva aunque se cierre la app)
create table if not exists public.respaldos_historial (
  id          uuid primary key default gen_random_uuid(),
  fecha       timestamptz not null default now(),
  tipo        text not null check (tipo in ('manual','automatico','cierre','servidor','descarga_servidor','antes_de_restaurar','restauracion')),
  estado      text not null check (estado in ('exitoso','fallido','omitido')),
  archivo     text,
  tamano      bigint,
  ubicacion   text,
  sha256      text,
  respaldo_id uuid,
  equipo      text,
  mensaje     text,
  usuario     uuid default auth.uid()
);
create index if not exists respaldos_historial_fecha on public.respaldos_historial (fecha desc);

-- Estado del respaldo nocturno (por si la tarea programada no se pudo crear)
create table if not exists public.respaldos_estado (
  id                 int primary key default 1 check (id = 1),
  nocturno_activo    boolean not null default false,
  nocturno_mensaje   text,
  actualizado        timestamptz not null default now()
);
insert into public.respaldos_estado (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. QUÉ SE RESPALDA: todas las tablas de la app, en orden de dependencias
--    (primero las que no dependen de otras). No entran las del propio módulo.
-- ---------------------------------------------------------------------
create or replace function public.respaldo_tablas() returns text[]
language sql stable security definer set search_path = public as $$
  with recursive t as (
    select c.oid, c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       and c.relname not in ('respaldos_clave','respaldos_servidor','respaldos_historial','respaldos_estado')
  ),
  dep as (   -- a depende de b
    select distinct k.conrelid a, k.confrelid b from pg_constraint k
     where k.contype = 'f' and k.conrelid in (select oid from t) and k.confrelid in (select oid from t) and k.conrelid <> k.confrelid
  ),
  nivel(oid, n) as (
    select oid, 0 from t
    union all
    select d.a, nivel.n + 1 from dep d join nivel on nivel.oid = d.b where nivel.n < 60
  )
  select array_agg(relname order by n, relname) from (select t.relname, max(nivel.n) n from t join nivel on nivel.oid = t.oid group by t.relname) x
$$;
revoke execute on function public.respaldo_tablas() from public, anon, authenticated;

-- Huella de la estructura (tablas y columnas): sirve para ver si un respaldo es compatible
create or replace function public.respaldo_formato() returns text
language sql stable security definer set search_path = public as $$
  select md5(string_agg(c.table_name || '.' || c.column_name || ':' || c.data_type, ',' order by c.table_name, c.column_name))
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = any(public.respaldo_tablas())
$$;

-- Última modificación de datos (la auditoría registra todo cambio)
create or replace function public.respaldo_ultimo_cambio() returns timestamptz
language sql stable security definer set search_path = public as $$
  select max(fecha) from public.auditoria
$$;

-- ---------------------------------------------------------------------
-- 3. GENERAR: una sola consulta = una foto consistente de todos los datos
--    (aunque alguien esté registrando algo en ese momento)
-- ---------------------------------------------------------------------
create or replace function public.respaldo_interno() returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare tabs text[] := public.respaldo_tablas(); q text; datos text; cuenta jsonb; sha text; clave text; t text;
begin
  -- Una sola consulta (foto consistente), sin límite de cantidad de tablas
  q := 'select jsonb_object_agg(k, v)::text from (' ||
       (select string_agg(format('select %L k, coalesce((select jsonb_agg(to_jsonb(x)) from public.%I x), ''[]''::jsonb) v', n, n), ' union all ')
          from unnest(tabs) n) || ') s';
  execute q into datos;
  select jsonb_object_agg(k, jsonb_array_length(v)) into cuenta from jsonb_each(datos::jsonb) e(k, v);
  sha := encode(extensions.digest(convert_to(datos, 'UTF8'), 'sha256'), 'hex');
  select r.clave into clave from public.respaldos_clave r where id = 1;
  return jsonb_build_object(
    'app', 'GasBol Control', 'version_app', '10', 'formato', public.respaldo_formato(),
    'creado', now(), 'id', gen_random_uuid(), 'tablas', cuenta, 'orden', to_jsonb(tabs),
    'ultimo_cambio', public.respaldo_ultimo_cambio(),
    'sha256', sha, 'firma', encode(extensions.hmac(sha, clave, 'sha256'), 'hex'),
    'tamano', octet_length(datos), 'datos', datos);
end $$;
revoke execute on function public.respaldo_interno() from public, anon, authenticated;

-- Para la app (solo socios)
create or replace function public.generar_respaldo() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo los socios pueden hacer respaldos'; end if;
  return public.respaldo_interno();
end $$;

-- Registrar en el historial lo que pasó en la computadora (éxito o error)
create or replace function public.registrar_respaldo(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo los socios pueden hacer respaldos'; end if;
  insert into public.respaldos_historial (tipo, estado, archivo, tamano, ubicacion, sha256, respaldo_id, equipo, mensaje)
  values (p->>'tipo', p->>'estado', p->>'archivo', nullif(p->>'tamano','')::bigint, p->>'ubicacion', p->>'sha256',
          nullif(p->>'respaldo_id','')::uuid, left(p->>'equipo', 80), left(p->>'mensaje', 1000));
end $$;

-- ---------------------------------------------------------------------
-- 4. COPIA NOCTURNA EN EL SERVIDOR (y retención de 30)
-- ---------------------------------------------------------------------
create or replace function public.guardar_respaldo_servidor(p_tipo text) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare r jsonb; nid uuid; ult public.respaldos_servidor;
begin
  select * into ult from public.respaldos_servidor where tipo <> 'antes_de_restaurar' order by creado desc limit 1;
  -- si no hubo cambios desde la última copia, no se hace otra igual
  if p_tipo = 'nocturno' and ult.id is not null and ult.ultimo_cambio is not distinct from public.respaldo_ultimo_cambio() then
    insert into public.respaldos_historial (tipo, estado, mensaje, usuario) values ('servidor', 'omitido', 'Sin cambios desde la copia anterior', null);
    return ult.id;
  end if;
  r := public.respaldo_interno();
  insert into public.respaldos_servidor (tipo, formato, datos, sha256, firma, tamano, tablas, ultimo_cambio, usuario)
  values (p_tipo, r->>'formato', r->>'datos', r->>'sha256', r->>'firma', (r->>'tamano')::bigint, r->'tablas',
          (r->>'ultimo_cambio')::timestamptz, auth.uid())
  returning id into nid;
  -- se conserva la nueva y se borran las más antiguas (máximo 30)
  delete from public.respaldos_servidor where id in (
    select id from public.respaldos_servidor order by creado desc offset 30);
  insert into public.respaldos_historial (tipo, estado, tamano, ubicacion, sha256, respaldo_id, mensaje, usuario)
  values (case when p_tipo = 'antes_de_restaurar' then 'antes_de_restaurar' else 'servidor' end, 'exitoso',
          (r->>'tamano')::bigint, 'Servidor (Supabase)', r->>'sha256', nid, null, auth.uid());
  return nid;
end $$;
revoke execute on function public.guardar_respaldo_servidor(text) from public, anon, authenticated;

create or replace function public.respaldo_nocturno() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.guardar_respaldo_servidor('nocturno');
exception when others then
  insert into public.respaldos_historial (tipo, estado, mensaje, usuario) values ('servidor', 'fallido', sqlerrm, null);
end $$;
revoke execute on function public.respaldo_nocturno() from public, anon, authenticated;

-- Copia en el servidor pedida por un socio (por ejemplo antes de restaurar)
create or replace function public.respaldo_servidor_ahora(p_tipo text default 'manual') returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo los socios pueden hacer respaldos'; end if;
  if p_tipo not in ('manual','antes_de_restaurar') then raise exception 'Tipo no válido'; end if;
  return public.guardar_respaldo_servidor(p_tipo);
end $$;

create or replace function public.respaldos_servidor_lista()
returns table (id uuid, creado timestamptz, tipo text, tamano bigint, sha256 text, tablas jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.es_socio() then raise exception 'Solo los socios ven los respaldos'; end if;
  return query select r.id, r.creado, r.tipo, r.tamano, r.sha256, r.tablas from public.respaldos_servidor r order by r.creado desc;
end $$;

-- Bajar una copia del servidor (para guardarla como ZIP en la carpeta)
create or replace function public.respaldo_servidor_obtener(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.respaldos_servidor;
begin
  if not public.es_socio() then raise exception 'Solo los socios ven los respaldos'; end if;
  select * into r from public.respaldos_servidor where id = p_id;
  if r.id is null then raise exception 'Esa copia ya no está en el servidor'; end if;
  return jsonb_build_object('app', 'GasBol Control', 'version_app', '10', 'formato', r.formato, 'creado', r.creado, 'id', r.id,
    'tablas', r.tablas, 'ultimo_cambio', r.ultimo_cambio, 'sha256', r.sha256, 'firma', r.firma, 'tamano', r.tamano, 'datos', r.datos, 'tipo', r.tipo);
end $$;

-- Resumen para la pantalla
create or replace function public.respaldos_resumen() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.es_socio() then raise exception 'Solo los socios ven los respaldos'; end if;
  return jsonb_build_object(
    'ultimo_cambio', public.respaldo_ultimo_cambio(),
    'nocturno_activo', (select nocturno_activo from public.respaldos_estado where id = 1),
    'nocturno_mensaje', (select nocturno_mensaje from public.respaldos_estado where id = 1),
    'servidor', (select count(*) from public.respaldos_servidor),
    'ultimo_servidor', (select max(creado) from public.respaldos_servidor),
    'formato', public.respaldo_formato());
end $$;

-- ---------------------------------------------------------------------
-- 5. COMPATIBILIDAD Y VALIDACIÓN (antes de restaurar)
-- ---------------------------------------------------------------------
create or replace function public.respaldo_validar(p_datos text, p_sha text, p_firma text, p_formato text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare sha text; clave text; d jsonb; faltan text[]; avisos text[] := '{}'; t text; cols text[];
begin
  if not public.es_socio() then raise exception 'Solo los socios pueden restaurar'; end if;
  sha := encode(extensions.digest(convert_to(p_datos, 'UTF8'), 'sha256'), 'hex');
  if sha <> coalesce(p_sha, '') then
    return jsonb_build_object('valido', false, 'motivo', 'El archivo está dañado: su contenido no coincide con la huella (SHA-256) del respaldo');
  end if;
  select r.clave into clave from public.respaldos_clave r where id = 1;
  if encode(extensions.hmac(sha, clave, 'sha256'), 'hex') <> coalesce(p_firma, '') then
    return jsonb_build_object('valido', false, 'motivo', 'El respaldo no fue creado por esta app o fue modificado: no se puede restaurar');
  end if;
  begin d := p_datos::jsonb; exception when others then
    return jsonb_build_object('valido', false, 'motivo', 'El contenido del respaldo no se puede leer'); end;
  -- tablas del respaldo que no existen ahora (respaldo de una versión más nueva)
  select array_agg(k) into faltan from jsonb_object_keys(d) k where k <> all(public.respaldo_tablas());
  if faltan is not null then
    return jsonb_build_object('valido', false, 'motivo', 'El respaldo es de una versión más nueva de la app (tiene: ' || array_to_string(faltan, ', ') || '). Primero instala esa versión.');
  end if;
  if p_formato is distinct from public.respaldo_formato() then
    avisos := avisos || 'El respaldo es de una versión anterior de la app: los datos nuevos que no existían entonces quedarán con sus valores por defecto.'::text;
  end if;
  foreach t in array public.respaldo_tablas() loop
    if not d ? t then avisos := avisos || format('La tabla %s no está en el respaldo: quedará vacía.', t); end if;
  end loop;
  return jsonb_build_object('valido', true, 'avisos', to_jsonb(avisos),
    'tablas', (select jsonb_object_agg(k, jsonb_array_length(v)) from jsonb_each(d) e(k, v)));
end $$;

-- ---------------------------------------------------------------------
-- 6. RESTAURAR: todo dentro de una sola transacción.
--    Si algo falla en cualquier paso, PostgreSQL deshace todo y los datos
--    quedan exactamente como estaban (nunca a medias).
-- ---------------------------------------------------------------------
create or replace function public.restaurar_respaldo(p_datos text, p_sha text, p_firma text, p_formato text, p_confirmacion text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  v jsonb; d jsonb; tabs text[] := public.respaldo_tablas(); t text; cols text; n bigint; esperado bigint;
  s record; resumen jsonb := '{}'; yo uuid := auth.uid(); mi_perfil public.profiles;
begin
  if not public.es_socio() then raise exception 'Solo los socios pueden restaurar'; end if;
  if p_confirmacion <> 'RESTAURAR' then raise exception 'Escribe RESTAURAR para confirmar'; end if;
  v := public.respaldo_validar(p_datos, p_sha, p_firma, p_formato);
  if not (v->>'valido')::boolean then raise exception '%', v->>'motivo'; end if;
  d := p_datos::jsonb;
  select * into mi_perfil from public.profiles where id = yo;

  -- 1) Nadie puede escribir mientras se restaura
  foreach t in array tabs loop execute format('lock table public.%I in access exclusive mode', t); end loop;
  -- 2) Se apagan los controles de la app (los de integridad entre tablas siguen activos)
  foreach t in array tabs loop execute format('alter table public.%I disable trigger user', t); end loop;
  -- 3) Se vacían las tablas y se cargan en orden de dependencias
  execute 'truncate table ' || (select string_agg(format('public.%I', x), ', ') from unnest(tabs) x);
  begin
  foreach t in array tabs loop
    if d ? t and jsonb_array_length(d->t) > 0 then
      -- solo las columnas que existen ahora; las nuevas toman su valor por defecto
      select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position) into cols
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = t
         and exists (select 1 from jsonb_object_keys(d->t->0) k where k = c.column_name)
         and c.is_generated = 'NEVER' and c.identity_generation is distinct from 'ALWAYS';
      execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)', t, cols, cols, t) using d->t;
    end if;
  end loop;
  exception
    when foreign_key_violation then
      raise exception 'El respaldo menciona datos que ya no existen (por ejemplo, un usuario borrado de Supabase): no se restauró nada. Detalle: %', sqlerrm;
    when others then
      raise exception 'No se pudo cargar la tabla %: no se restauró nada. Detalle: %', t, sqlerrm;
  end;
  -- 4) Los contadores (N° de orden, de compra…) siguen desde el último número
  for s in
    select substring(c.column_default from 'nextval\(''([^'']+)''') seq, c.table_name tab, c.column_name col
      from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = any(tabs) and c.column_default like 'nextval(%'
  loop
    begin
      execute format('select setval(%L, greatest(coalesce((select max(%I) from public.%I), 0), 1), (select count(*) > 0 from public.%I))', s.seq, s.col, s.tab, s.tab);
    exception when undefined_table or undefined_column then null;
    end;
  end loop;
  -- 5) Se vuelven a encender los controles
  foreach t in array tabs loop execute format('alter table public.%I enable trigger user', t); end loop;
  -- 6) Comprobación: cada tabla debe tener exactamente las filas del respaldo
  foreach t in array tabs loop
    execute format('select count(*) from public.%I', t) into n;
    esperado := case when d ? t then jsonb_array_length(d->t) else 0 end;
    if n <> esperado then raise exception 'La tabla % quedó con % filas y el respaldo tiene %: se deshace la restauración', t, n, esperado; end if;
    resumen := resumen || jsonb_build_object(t, n);
  end loop;
  -- 7) Usuarios creados después del respaldo: su cuenta sigue, pero queda desactivada hasta que un socio la revise
  insert into public.profiles (id, email, nombre, rol, activo)
  select u.id, u.email, coalesce(u.raw_user_meta_data->>'nombre', u.email), 'ayudante', false
    from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)
  on conflict (id) do nothing;
  -- quien restaura no puede quedar fuera de la app
  if not exists (select 1 from public.profiles where id = yo and rol = 'socio' and activo) then
    raise exception 'En ese respaldo tú no eras socio activo: se deshace la restauración para que no pierdas el acceso';
  end if;
  insert into public.auditoria (tabla, registro_id, accion, usuario, despues)
  values ('respaldos', null, 'restauracion', yo, jsonb_build_object('sha256', p_sha, 'tablas', resumen));
  insert into public.respaldos_historial (tipo, estado, sha256, mensaje, usuario)
  values ('restauracion', 'exitoso', p_sha, 'Restauración completa', yo);
  return jsonb_build_object('ok', true, 'tablas', resumen, 'avisos', v->'avisos');
end $$;

-- Restaurar directamente una copia guardada en el servidor
create or replace function public.restaurar_respaldo_servidor(p_id uuid, p_confirmacion text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare r public.respaldos_servidor;
begin
  if not public.es_socio() then raise exception 'Solo los socios pueden restaurar'; end if;
  select * into r from public.respaldos_servidor where id = p_id;
  if r.id is null then raise exception 'Esa copia ya no está en el servidor'; end if;
  return public.restaurar_respaldo(r.datos, r.sha256, r.firma, r.formato, p_confirmacion);
end $$;

-- ---------------------------------------------------------------------
-- 7. TAREA PROGRAMADA: todas las noches a las 23:00 de Bolivia (03:00 UTC)
--    Usa pg_cron de Supabase. Si no se puede activar, la pantalla lo avisa.
-- ---------------------------------------------------------------------
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then null;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $c$select cron.unschedule(jobid) from cron.job where jobname = 'gasbol-respaldo-nocturno'$c$;
      execute $c$select cron.schedule('gasbol-respaldo-nocturno', '0 3 * * *', 'select public.respaldo_nocturno()')$c$;
      update public.respaldos_estado set nocturno_activo = true, nocturno_mensaje = 'Todas las noches a las 23:00', actualizado = now() where id = 1;
    exception when others then
      update public.respaldos_estado set nocturno_activo = false, nocturno_mensaje = 'No se pudo programar: ' || sqlerrm, actualizado = now() where id = 1;
    end;
  else
    update public.respaldos_estado set nocturno_activo = false,
      nocturno_mensaje = 'Falta activar "Cron" en Supabase (Integrations → Cron) y volver a pegar este archivo', actualizado = now() where id = 1;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 8. SEGURIDAD (RLS)
-- ---------------------------------------------------------------------
alter table public.respaldos_clave enable row level security;       -- sin políticas: nadie la lee desde la app
alter table public.respaldos_servidor enable row level security;    -- solo por funciones
alter table public.respaldos_estado enable row level security;
alter table public.respaldos_historial enable row level security;
drop policy if exists rh_leer on public.respaldos_historial;
create policy rh_leer on public.respaldos_historial for select to authenticated using (public.es_socio());
drop policy if exists re_leer on public.respaldos_estado;
create policy re_leer on public.respaldos_estado for select to authenticated using (public.es_socio());

revoke all on public.respaldos_clave from anon, authenticated;
revoke all on public.respaldos_servidor from anon, authenticated;
revoke execute on function public.generar_respaldo() from anon;
revoke execute on function public.restaurar_respaldo(text, text, text, text, text) from anon;
revoke execute on function public.restaurar_respaldo_servidor(uuid, text) from anon;
revoke execute on function public.respaldo_validar(text, text, text, text) from anon;

-- Fin del archivo 10


-- #####################################################################
-- ###  11_programa_facturas.sql
-- #####################################################################
-- =====================================================================
-- GasBol Control · 11 · FACTURAS ENTREGADAS AL PROGRAMA DEL GOBIERNO
-- Pegar una sola vez en Supabase → SQL Editor (después del 10).
-- Se puede volver a ejecutar sin problema.
--
--   · Cada factura que se entrega al programa: N° de factura, fecha y monto,
--     con las órdenes que cubre (y foto o PDF opcional).
--   · El pago del programa se sigue registrando como siempre (por órdenes):
--     la factura pasa sola a "Pago parcial" o "Pagada" según lo cobrado.
--   · Nada se borra: una factura con error se anula con motivo (auditoría).
-- =====================================================================

create table if not exists public.programa_facturas (
  id               uuid primary key default gen_random_uuid(),
  numero_factura   text not null,
  fecha            date not null default public.hoy_bo(),
  monto            numeric(12,2) not null check (monto > 0),
  sucursal_id      uuid references public.sucursales(id),
  observaciones    text,
  comprobante      text,
  usuario          uuid default auth.uid() references auth.users(id),
  creado           timestamptz not null default now(),
  anulado          boolean not null default false,
  motivo_anulacion text
);
create unique index if not exists uq_programa_factura_numero on public.programa_facturas(upper(btrim(numero_factura))) where not anulado;

-- Cada orden enviada al programa puede ir en una factura (vigente)
alter table public.programa_cobros add column if not exists factura_id uuid references public.programa_facturas(id);
create index if not exists idx_programa_cobros_factura on public.programa_cobros(factura_id);

drop trigger if exists trg_auditoria on public.programa_facturas;
create trigger trg_auditoria after insert or update or delete on public.programa_facturas
  for each row execute function public.registrar_auditoria();

alter table public.programa_facturas enable row level security;
drop policy if exists pf_leer on public.programa_facturas;
create policy pf_leer on public.programa_facturas for select to authenticated
  using (public.puede('programa') and (public.es_socio() or sucursal_id is null or sucursal_id = public.mi_sucursal()));
-- se crean y anulan solo con las funciones de abajo

-- ---------------------------------------------------------------------
-- Registrar una factura entregada al programa
-- p = {numero, fecha, monto, observaciones, comprobante, cobros:[id de cobro]}
-- ---------------------------------------------------------------------
create or replace function public.registrar_factura_programa(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare fid uuid; f date; m numeric; nro text; c public.programa_cobros; ids uuid[]; sucs uuid[];
begin
  if not public.puede('programa','editar') then raise exception 'No tienes permiso para registrar facturas del programa'; end if;
  nro := btrim(coalesce(p->>'numero',''));
  if nro = '' then raise exception 'Escribe el N° de factura'; end if;
  f := coalesce(nullif(p->>'fecha','')::date, public.hoy_bo());
  if f > public.hoy_bo() then raise exception 'La fecha de la factura no puede ser futura'; end if;
  m := nullif(p->>'monto','')::numeric;
  if m is null or m <= 0 then raise exception 'El monto de la factura debe ser mayor a 0'; end if;
  if exists (select 1 from public.programa_facturas where upper(btrim(numero_factura)) = upper(nro) and not anulado) then
    raise exception 'La factura N° % ya está registrada', nro;
  end if;
  select coalesce(array_agg(x::uuid), '{}') into ids from jsonb_array_elements_text(coalesce(p->'cobros','[]')) x;
  if cardinality(ids) = 0 then raise exception 'Marca las órdenes que van en esta factura'; end if;
  for c in select * from public.programa_cobros where id = any(ids) for update loop
    if c.estado not in ('enviado','observado') then raise exception 'Una de las órdenes ya no está por cobrar'; end if;
    if c.factura_id is not null and exists (select 1 from public.programa_facturas where id = c.factura_id and not anulado) then
      raise exception 'Una de las órdenes ya está en otra factura';
    end if;
    if not public.es_socio() and c.sucursal_id <> public.mi_sucursal() then raise exception 'Una de las órdenes es de otra sucursal'; end if;
  end loop;
  if (select count(*) from public.programa_cobros where id = any(ids)) <> cardinality(ids) then raise exception 'Una de las órdenes no existe'; end if;
  select array_agg(distinct sucursal_id) into sucs from public.programa_cobros where id = any(ids);
  insert into public.programa_facturas (numero_factura, fecha, monto, sucursal_id, observaciones, comprobante)
  values (nro, f, m, case when cardinality(sucs) = 1 then sucs[1] end,
          nullif(btrim(p->>'observaciones'),''), nullif(p->>'comprobante',''))
  returning id into fid;
  update public.programa_cobros set factura_id = fid where id = any(ids);
  return fid;
end $$;

-- ---------------------------------------------------------------------
-- Anular una factura registrada por error (sus órdenes quedan libres)
-- ---------------------------------------------------------------------
create or replace function public.anular_factura_programa(p_factura uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare fa public.programa_facturas;
begin
  if not public.puede('programa','editar') then raise exception 'No tienes permiso'; end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Escribe el motivo'; end if;
  select * into fa from public.programa_facturas where id = p_factura for update;
  if fa.id is null or fa.anulado then raise exception 'Factura no encontrada'; end if;
  if not public.es_socio() and fa.sucursal_id is distinct from public.mi_sucursal() then raise exception 'La factura es de otra sucursal'; end if;
  if exists (select 1 from public.programa_cobros where factura_id = fa.id and estado = 'pagado') then
    raise exception 'El programa ya pagó órdenes de esta factura: primero anula ese pago (Pagos recibidos)';
  end if;
  update public.programa_cobros set factura_id = null where factura_id = fa.id;
  update public.programa_facturas set anulado = true, motivo_anulacion = p_motivo where id = fa.id;
end $$;

-- ---------------------------------------------------------------------
-- Lista de facturas con lo cobrado y su estado
-- ---------------------------------------------------------------------
drop function if exists public.programa_facturas_lista(uuid);
create or replace function public.programa_facturas_lista(p_sucursal uuid default null)
returns table (id uuid, numero_factura text, fecha date, monto numeric, sucursal_id uuid, sucursal text,
               observaciones text, comprobante text, anulado boolean, motivo_anulacion text, creado timestamptz,
               ordenes int, ordenes_texto text, ordenes_monto numeric, cobrado numeric, pendientes int,
               estado text, dias int, fecha_ultimo_pago date, cobros uuid[], pagos uuid[])
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare suc uuid := case when public.es_socio() then p_sucursal else public.mi_sucursal() end;
begin
  if not public.puede('programa') then raise exception 'No tienes acceso al programa'; end if;
  return query
  select fa.id, fa.numero_factura, fa.fecha, fa.monto, fa.sucursal_id, coalesce(s.nombre, 'Varias'),
         fa.observaciones, fa.comprobante, fa.anulado, fa.motivo_anulacion, fa.creado,
         coalesce(x.n, 0)::int, x.texto, coalesce(x.debe, 0), coalesce(x.cobrado, 0), coalesce(x.pend, 0)::int,
         case when fa.anulado then 'anulada'
              when coalesce(x.n,0) > 0 and coalesce(x.pend,0) = 0 then 'pagada'
              when coalesce(x.cobrado,0) > 0 then 'parcial'
              else 'pendiente' end,
         (coalesce(case when coalesce(x.n,0) > 0 and coalesce(x.pend,0) = 0 then x.ult end, public.hoy_bo()) - fa.fecha)::int,
         x.ult, coalesce(x.ids, '{}'), coalesce(x.pagos, '{}')
    from public.programa_facturas fa
    left join public.sucursales s on s.id = fa.sucursal_id
    left join lateral (
      select count(*) n,
             string_agg('N° ' || o.numero || coalesce(' ' || v.placa, ''), ', ' order by o.numero) texto,
             sum(c.monto) debe,
             sum(case when c.estado = 'pagado' then c.monto_pagado else 0 end) cobrado,
             count(*) filter (where c.estado <> 'pagado') pend,
             max(c.fecha_pago) ult,
             array_agg(c.id) ids,
             array_remove(array_agg(distinct c.pago_id), null) pagos
        from public.programa_cobros c
        join public.ordenes o on o.id = c.orden_id
        left join public.vehiculos v on v.id = o.vehiculo_id
       where c.factura_id = fa.id and c.estado <> 'anulado'
    ) x on true
   where (suc is null or fa.sucursal_id is null or fa.sucursal_id = suc)
   order by fa.anulado, fa.fecha desc, fa.creado desc;
end $$;

grant execute on function public.registrar_factura_programa(jsonb) to authenticated;
grant execute on function public.anular_factura_programa(uuid, text) to authenticated;
grant execute on function public.programa_facturas_lista(uuid) to authenticated;

-- Listo. En la app: Programa del gobierno → "Facturas al gobierno".


-- #####################################################################
-- ###  12_pago_combinado.sql
-- #####################################################################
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


-- #####################################################################
-- ###  13_factura_orden.sql
-- #####################################################################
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


-- #####################################################################
-- ###  14_sin_internet.sql
-- #####################################################################
-- =====================================================================
-- GasBol Control · 14 · TRABAJAR SIN INTERNET (sincronización)
-- Pegar una sola vez en Supabase → SQL Editor (después del 13).
-- Se puede volver a ejecutar sin problema.
--
--   Cuando se corta Internet, la app guarda en el equipo lo que se registra
--   (órdenes, cobros, clientes, gastos…). Al volver la conexión, lo envía
--   aquí, operación por operación:
--     · Cada operación tiene un identificador único (UUID): si llega dos
--       veces, se aplica UNA sola vez (sin duplicados).
--     · Se aplica con los permisos y reglas de siempre del usuario que la
--       hizo (RLS, validaciones, saldos, factura obligatoria…). Sincronizar
--       NO es aprobar: si una regla no se cumple, la operación queda
--       "rechazada" con el motivo.
--     · Al cambiar un dato que otra persona cambió mientras tanto, NO se
--       sobrescribe: queda como "conflicto" para que alguien decida.
--     · Todo queda registrado (quién, qué equipo, cuándo se hizo y cuándo
--       llegó). Nada se borra.
-- =====================================================================

create table if not exists public.sync_operaciones (
  id            uuid primary key,                -- UUID que generó el equipo
  usuario       uuid not null default auth.uid() references auth.users(id),
  dispositivo   text,
  tipo          text not null check (tipo in ('rpc','insert','upsert','patch')),
  objeto        text,                            -- función o tabla
  descripcion   text,
  args          jsonb,
  creado_local  timestamptz,                     -- cuándo se hizo en el equipo
  recibido      timestamptz not null default now(),
  estado        text not null check (estado in ('aplicado','rechazado','conflicto')),
  resultado     jsonb,
  error         text,
  resuelto      boolean not null default false,
  resuelto_por  uuid references auth.users(id),
  resuelto_en   timestamptz,
  nota          text
);
create index if not exists idx_sync_usuario on public.sync_operaciones(usuario, recibido desc);
create index if not exists idx_sync_estado on public.sync_operaciones(estado) where estado <> 'aplicado';

alter table public.sync_operaciones enable row level security;
drop policy if exists sync_leer on public.sync_operaciones;
create policy sync_leer on public.sync_operaciones for select to authenticated
  using (usuario = auth.uid() or public.es_socio());
drop policy if exists sync_insertar on public.sync_operaciones;
create policy sync_insertar on public.sync_operaciones for insert to authenticated
  with check (usuario = auth.uid());
-- se marca como revisada solo con la función de abajo

-- Qué NO se puede hacer sin Internet (contraseñas, respaldos, identidad, permisos)
create or replace function public.sync_bloqueado(p_tipo text, p_obj text) returns boolean
language sql immutable as $$
  select case when p_tipo = 'rpc' then
      p_obj like 'respaldo%' or p_obj like 'restaurar%' or p_obj like '%clave%' or p_obj like 'sync_%' or p_obj like 'crear_usuario%' or p_obj like 'crear_cuenta%'
      or p_obj like 'trg_%' or p_obj in ('solicitar_restablecer','descartar_solicitud','registrar_auditoria','guardar_mi_fondo',
                                         'restablecer_fondo','marcar_bienvenida','registrar_respaldo','generar_respaldo')
    else
      p_obj in ('profiles','empresa','colores_corporativos','auditoria','sync_operaciones','solicitudes_clave')
      or p_obj like 'respaldos%'
    end
$$;

-- Convierte un valor JSON al tipo del parámetro de la función
create or replace function public.sync_expr(p_ref text, p_tipo oid) returns text
language plpgsql stable as $$
declare t text := format_type(p_tipo, null);
begin
  if t = 'jsonb' then return p_ref;
  elsif t = 'json' then return p_ref || '::json';
  elsif t like '%[]' then
    return format('(select array_agg(x)::%s from jsonb_array_elements_text(%s) x)', t, p_ref);
  else
    return format('((%s) #>> ''{}'')::%s', p_ref, t);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Aplica una operación hecha sin Internet (una sola vez)
-- p_args según el tipo:
--   rpc    → {fn, args:{...}}
--   insert → {tabla, filas:[{...}]}           (cada fila trae su id)
--   upsert → {tabla, filas:[...], conflicto:'col1,col2'}
--   patch  → {tabla, filtros:{col:valor}, cambios:{...}, antes:{...}}
-- Devuelve {estado, resultado, error}
-- ---------------------------------------------------------------------
create or replace function public.sync_ejecutar(p_op uuid, p_tipo text, p_args jsonb, p_dispositivo text default null,
                                                p_creado timestamptz default null, p_desc text default null)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  prev public.sync_operaciones;
  obj text; est text := 'aplicado'; res jsonb; err text; q text;
  f record; upd text; cols text; act jsonb; k text; dif jsonb := '{}'; n int;
begin
  if auth.uid() is null then raise exception 'Inicia sesión para sincronizar'; end if;
  if p_op is null then raise exception 'Falta el identificador de la operación'; end if;

  -- ¿Ya llegó antes? → misma respuesta, no se aplica otra vez
  select * into prev from public.sync_operaciones where id = p_op;
  if prev.id is not null then
    if prev.usuario <> auth.uid() then raise exception 'Operación de otro usuario'; end if;
    return jsonb_build_object('estado', prev.estado, 'resultado', prev.resultado, 'error', prev.error, 'repetida', true);
  end if;

  obj := case when p_tipo = 'rpc' then p_args->>'fn' else p_args->>'tabla' end;
  if p_tipo not in ('rpc','insert','upsert','patch') or coalesce(obj,'') = '' then raise exception 'Operación no válida'; end if;
  if obj !~ '^[a-z_][a-z0-9_]*$' then raise exception 'Nombre no válido'; end if;

  if public.sync_bloqueado(p_tipo, obj) then
    est := 'rechazado'; err := 'Esta acción necesita Internet: hazla de nuevo con conexión.';
  else
    begin
      if p_tipo = 'rpc' then
        select p.oid, p.proname, p.prorettype, p.proretset, p.provolatile, p.proargnames, p.proargmodes,
               array(select unnest(p.proargtypes)) as tipos, p.pronargs
          into f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = obj
         order by p.pronargs desc limit 1;
        if f.oid is null then raise exception 'La función % no existe', obj; end if;
        if not has_function_privilege(f.oid, 'execute') then raise exception 'No tienes permiso para %', obj; end if;
        -- parámetros por nombre (los que no vienen usan su valor por defecto)
        select coalesce(string_agg(format('%I => %s', f.proargnames[i], public.sync_expr(format('$1->%L', f.proargnames[i]), f.tipos[i])), ', '), '')
          into cols
          from generate_subscripts(f.tipos, 1) i
         where (p_args->'args') ? f.proargnames[i];
        if f.prorettype = 'void'::regtype then
          execute format('select public.%I(%s)', obj, cols) using p_args->'args';
          res := null;
        elsif f.proretset then
          execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from public.%I(%s) t', obj, cols) into res using p_args->'args';
        else
          execute format('select to_jsonb(public.%I(%s))', obj, cols) into res using p_args->'args';
        end if;

      elsif p_tipo in ('insert','upsert') then
        if to_regclass('public.' || obj) is null then raise exception 'La tabla % no existe', obj; end if;
        select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position) into cols
          from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = obj
           and exists (select 1 from jsonb_array_elements(p_args->'filas') r where r ? c.column_name);
        if cols is null then raise exception 'Fila vacía'; end if;
        q := format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)', obj, cols, cols, obj);
        if p_tipo = 'upsert' then
          select string_agg(format('%I', btrim(x)), ', ') into k from unnest(string_to_array(coalesce(p_args->>'conflicto','id'), ',')) x;
          select string_agg(format('%s = excluded.%s', btrim(x), btrim(x)), ', ') into upd
            from unnest(string_to_array(cols, ', ')) x
           where btrim(x) <> '"id"' and btrim(x) <> 'id'
             and btrim(x) not in (select format('%I', btrim(y)) from unnest(string_to_array(coalesce(p_args->>'conflicto','id'), ',')) y);
          if upd is null then upd := format('%I = excluded.%I', split_part(k, ',', 1), split_part(k, ',', 1)); end if;
          q := q || format(' on conflict (%s) do update set %s', k, upd);
        end if;
        execute format('with ins as (%s returning *) select coalesce(jsonb_agg(to_jsonb(ins)), ''[]'') from ins', q)
          into res using p_args->'filas';

      else -- patch
        if to_regclass('public.' || obj) is null then raise exception 'La tabla % no existe', obj; end if;
        if jsonb_typeof(p_args->'filtros') <> 'object' or p_args->'filtros' = '{}' then raise exception 'Falta el filtro'; end if;
        select string_agg(format('t.%I = (jsonb_populate_record(null::public.%I, $1)).%I', key, obj, key), ' and ')
          into q from jsonb_object_keys(p_args->'filtros') key;
        -- control de conflicto: ¿alguien cambió estos datos mientras tanto?
        if jsonb_typeof(p_args->'antes') = 'object' and p_args->'antes' <> '{}' then
          execute format('select to_jsonb(t) from public.%I t where %s limit 1', obj, q) into act using p_args->'filtros';
          if act is not null then
            for k in select jsonb_object_keys(p_args->'antes') loop
              if (act->k) is distinct from (p_args->'antes'->k)
                 and not (jsonb_typeof(act->k) = 'number' and jsonb_typeof(p_args->'antes'->k) = 'number'
                          and (act->>k)::numeric = (p_args->'antes'->>k)::numeric) then
                dif := dif || jsonb_build_object(k, jsonb_build_object('antes', p_args->'antes'->k, 'ahora', act->k, 'mio', p_args->'cambios'->k));
              end if;
            end loop;
          end if;
        end if;
        -- si ya tiene exactamente el valor nuevo (se aplicó antes de cortarse la conexión), no hay conflicto
        if dif <> '{}' and act is not null and not exists (
             select 1 from jsonb_object_keys(p_args->'cambios') kk
              where (act->kk) is distinct from (p_args->'cambios'->kk)
                and not (jsonb_typeof(act->kk) = 'number' and jsonb_typeof(p_args->'cambios'->kk) = 'number'
                         and (act->>kk)::numeric = (p_args->'cambios'->>kk)::numeric)) then
          dif := '{}';
        end if;
        if dif <> '{}' then
          est := 'conflicto'; res := jsonb_build_object('diferencias', dif);
          err := 'Otra persona cambió este dato mientras no había Internet. No se sobrescribió: revisa y decide.';
        else
          select string_agg(format('%I', key), ', ') into cols from jsonb_object_keys(p_args->'cambios') key
           where exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = obj and c.column_name = key);
          if cols is null then raise exception 'Sin cambios'; end if;
          execute format('with up as (update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $2)) where %s returning t.*) select coalesce(jsonb_agg(to_jsonb(up)), ''[]'') from up',
                         obj, cols, cols, obj, q)
            into res using p_args->'filtros', p_args->'cambios';
          if jsonb_array_length(res) = 0 then
            raise exception 'No se pudo aplicar: el registro no existe o tu usuario no tiene permiso para cambiarlo';
          end if;
        end if;
      end if;
    exception
      -- problemas pasajeros (bloqueos, servidor ocupado): no se registra, el equipo reintenta
      when serialization_failure or deadlock_detected or lock_not_available or query_canceled or too_many_connections then
        raise;
      when unique_violation then
        if p_tipo = 'insert' and (select count(*) from jsonb_array_elements(p_args->'filas') r where r ? 'id') = jsonb_array_length(p_args->'filas') then
          execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from public.%I t where t.id in (select (r->>''id'')::uuid from jsonb_array_elements($1) r)', obj)
            into res using p_args->'filas';
          if jsonb_array_length(res) = jsonb_array_length(p_args->'filas') then
            est := 'aplicado'; err := null;   -- ya estaba guardado (se cortó la respuesta)
          else
            est := 'rechazado'; err := sqlerrm; res := null;
          end if;
        else
          est := 'rechazado'; err := sqlerrm; res := null;
        end if;
      when insufficient_privilege then
        est := 'rechazado'; err := 'Tu usuario no tiene permiso para esta acción.'; res := null;
      when others then
        est := 'rechazado'; err := case when sqlerrm like '%row-level security%' then 'Tu usuario no tiene permiso para esta acción.' else sqlerrm end; res := null;
    end;
  end if;

  insert into public.sync_operaciones (id, usuario, dispositivo, tipo, objeto, descripcion, args, creado_local, estado, resultado, error)
  values (p_op, auth.uid(), left(p_dispositivo, 80), p_tipo, obj, left(p_desc, 300),
          -- lo que no se permite sin Internet (contraseñas, usuarios, respaldos) no se guarda: podría traer una contraseña
          case when public.sync_bloqueado(p_tipo, obj) then jsonb_build_object('nota', 'datos no guardados') else p_args end,
          p_creado, est, res, err);
  return jsonb_build_object('estado', est, 'resultado', res, 'error', err);
end $$;
grant execute on function public.sync_ejecutar(uuid, text, jsonb, text, timestamptz, text) to authenticated;

-- Marcar como revisada una operación rechazada o en conflicto (no se borra)
create or replace function public.sync_marcar_revisada(p_op uuid, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sync_operaciones set resuelto = true, resuelto_por = auth.uid(), resuelto_en = now(), nota = left(p_nota, 300)
   where id = p_op and estado <> 'aplicado' and (usuario = auth.uid() or public.es_socio());
  if not found then raise exception 'Operación no encontrada'; end if;
end $$;
grant execute on function public.sync_marcar_revisada(uuid, text) to authenticated;

-- Para los socios: lo que no se pudo aplicar, de todos los equipos
create or replace function public.sync_problemas(p_dias int default 30)
returns table (id uuid, usuario text, dispositivo text, tipo text, objeto text, descripcion text, creado_local timestamptz,
               recibido timestamptz, estado text, error text, resultado jsonb, resuelto boolean, nota text)
language sql stable security definer set search_path = public as $$
  select s.id, coalesce(p.nombre, p.email), s.dispositivo, s.tipo, s.objeto, s.descripcion, s.creado_local, s.recibido,
         s.estado, s.error, s.resultado, s.resuelto, s.nota
    from public.sync_operaciones s left join public.profiles p on p.id = s.usuario
   where s.estado <> 'aplicado' and s.recibido > now() - make_interval(days => p_dias)
     and (s.usuario = auth.uid() or public.es_socio())
   order by s.resuelto, s.recibido desc
$$;
grant execute on function public.sync_problemas(int) to authenticated;

-- Para saber si el servidor responde (el indicador de la app lo usa)
create or replace function public.sync_ping() returns timestamptz language sql stable as $$ select now() $$;
grant execute on function public.sync_ping() to anon, authenticated;

-- Listo. La app sincroniza sola al volver Internet.


-- #####################################################################
-- ###  15_auditoria.sql
-- #####################################################################
-- =====================================================================
-- GasBol · Archivo 15: correcciones de la auditoría (seguridad y datos)
-- Pegar en Supabase → SQL Editor → Run, DESPUÉS del 14.
-- Se puede volver a ejecutar sin problema (también conviene volver a
-- ejecutarlo si en el futuro se pega otro archivo nuevo).
--
-- Qué corrige:
--  A. Funciones del técnico y del conteo que dejaban pasar a alguien SIN
--     sesión (o a cualquiera en órdenes sin técnico asignado).
--  B. Dos cobros al mismo tiempo podían pasar el saldo y dejar mal el
--     "pagado" de la orden. Igual para pagos de compras/gastos fijos y
--     movimientos de caja. Ahora se atienden uno por uno.
--  C. Nadie sin sesión puede ejecutar funciones de la base (salvo pedir
--     el restablecimiento de contraseña). Las funciones internas (stock,
--     saldos, adelantos de sueldo, gastos fijos…) solo las usa la propia
--     base, no se pueden llamar desde fuera.
--  D. Precio negativo en productos de la orden y textos gigantes.
-- =====================================================================

-- ---------- A y B: funciones corregidas ----------
-- orden_taller
CREATE OR REPLACE FUNCTION public.orden_taller(p_orden uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes; r jsonb;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or auth.uid() is null or not coalesce(o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid(), false) then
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
end $function$;

-- taller_agregar_repuesto
CREATE OR REPLACE FUNCTION public.taller_agregar_repuesto(p_orden uuid, p_producto uuid, p_cantidad numeric, p_serie text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or auth.uid() is null or not coalesce(o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid(), false) then raise exception 'Esta orden no está asignada a ti'; end if;
  if o.estado not in ('recibido','en_trabajo') then raise exception 'La orden ya está terminada: pide a la secretaria que cargue el repuesto'; end if;
  insert into public.orden_repuestos (orden_id, producto_id, cantidad, nro_serie, vendido) values (p_orden, p_producto, p_cantidad, p_serie, false);
end $function$;

-- taller_observacion
CREATE OR REPLACE FUNCTION public.taller_observacion(p_orden uuid, p_texto text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or auth.uid() is null or not coalesce(o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid(), false) then raise exception 'Esta orden no está asignada a ti'; end if;
  update public.ordenes set obs_tecnico = p_texto where id = p_orden;
end $function$;

-- taller_cambiar_estado
CREATE OR REPLACE FUNCTION public.taller_cambiar_estado(p_orden uuid, p_estado text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if auth.uid() is null or o.tecnico_id is distinct from auth.uid() then raise exception 'Solo el técnico asignado cambia el estado'; end if;
  if not ((o.estado = 'recibido' and p_estado = 'en_trabajo') or (o.estado = 'en_trabajo' and p_estado = 'terminado')) then
    raise exception 'Cambio de estado no permitido';
  end if;
  update public.ordenes set estado = p_estado where id = p_orden;
end $function$;

-- taller_anular_repuesto
CREATE OR REPLACE FUNCTION public.taller_anular_repuesto(p_linea uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.orden_repuestos; o public.ordenes;
begin
  select * into r from public.orden_repuestos where id = p_linea;
  select * into o from public.ordenes where id = r.orden_id;
  if auth.uid() is null or r.creado_por is distinct from auth.uid() or r.vendido then raise exception 'Solo puedes quitar los repuestos que tú cargaste'; end if;
  if o.estado not in ('recibido','en_trabajo') then raise exception 'La orden ya está terminada'; end if;
  update public.orden_repuestos set anulado = true, motivo_anulacion = p_motivo where id = p_linea;
end $function$;

-- iniciar_conteo
CREATE OR REPLACE FUNCTION public.iniciar_conteo(p_conteo uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.conteos;
begin
  select * into c from public.conteos where id = p_conteo for update;
  if c.id is null then raise exception 'Conteo no encontrado'; end if;
  if c.id is null or auth.uid() is null or c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado = 'cerrado' then raise exception 'El conteo ya está cerrado'; end if;
  insert into public.conteo_items (conteo_id, producto_id)
  select c.id, p.id from public.productos p
   where p.activo or exists (select 1 from public.stock s where s.producto_id = p.id and s.sucursal_id = c.sucursal_id and s.cantidad <> 0)
  on conflict (conteo_id, producto_id) do nothing;
  update public.conteos set estado = 'en_curso', iniciado_en = coalesce(iniciado_en, now()) where id = c.id;
end $function$;

-- guardar_conteo
CREATE OR REPLACE FUNCTION public.guardar_conteo(p_conteo uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.conteos; it jsonb;
begin
  select * into c from public.conteos where id = p_conteo;
  if c.id is null or auth.uid() is null or c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado <> 'en_curso' then raise exception 'El conteo no está en curso'; end if;
  for it in select * from jsonb_array_elements(p) loop
    if nullif(it->>'contado','') is not null and (it->>'contado')::numeric < 0 then raise exception 'Lo contado no puede ser negativo'; end if;
    update public.conteo_items set contado = nullif(it->>'contado','')::numeric where id = (it->>'item_id')::uuid and conteo_id = c.id;
  end loop;
end $function$;

-- cerrar_conteo
CREATE OR REPLACE FUNCTION public.cerrar_conteo(p_conteo uuid, p_explicacion text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.conteos; i record; dif numeric; falt numeric := 0; sobr numeric := 0; mes text;
begin
  select * into c from public.conteos where id = p_conteo for update;
  if c.id is null or auth.uid() is null or c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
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
end $function$;

-- trg_pagos_validar
CREATE OR REPLACE FUNCTION public.trg_pagos_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o public.ordenes;
  saldo numeric;
begin
  select * into o from public.ordenes where id = new.orden_id for update;  -- un cobro a la vez por orden (evita cobrar de más)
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
end $function$;

-- trg_pagos_egresos_validar
CREATE OR REPLACE FUNCTION public.trg_pagos_egresos_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    select * into c from public.compras where id = new.compra_id for update;
    if c.id is null then raise exception 'Compra no encontrada'; end if;
    if c.estado <> 'aprobada' then raise exception 'Solo se pagan compras aprobadas'; end if;
    saldo := c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id);
    new.gasto_fijo_id := null; new.mes := null;
  else
    select * into g from public.gastos_fijos where id = new.gasto_fijo_id for update;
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
end $function$;

-- trg_caja_mov_validar
CREATE OR REPLACE FUNCTION public.trg_caja_mov_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  saldo numeric; tope numeric; disp numeric;
  toca_efectivo boolean; toca_qr boolean;
begin
  if tg_op = 'INSERT' then perform 1 from public.sucursales where id = new.sucursal_id for update; end if;  -- un movimiento de caja a la vez por sucursal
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
end $function$;

-- ---------- D: datos que no deben entrar ----------
do $$
declare r record;
begin
  for r in select * from (values
      ('orden_repuestos', 'orden_repuestos_precio_no_negativo', 'precio_unitario is null or precio_unitario >= 0'),
      ('clientes',        'clientes_nombre_largo',              'char_length(nombre) <= 150'),
      ('clientes',        'clientes_whatsapp_largo',            'whatsapp is null or char_length(whatsapp) <= 30'),
      ('vehiculos',       'vehiculos_placa_larga',              'char_length(placa) <= 20'),
      ('ordenes',         'ordenes_obs_larga',                  'observaciones is null or char_length(observaciones) <= 4000'),
      ('ordenes',         'ordenes_cliente_nombre_largo',       'cliente_nombre is null or char_length(cliente_nombre) <= 150'),
      ('productos',       'productos_nombre_largo',             'char_length(nombre) <= 200'),
      ('caja_movimientos','caja_concepto_largo',                'concepto is null or char_length(concepto) <= 500')
    ) as t(tabla, nombre, regla)
  loop
    if not exists (select 1 from pg_constraint where conname = r.nombre) then
      -- NOT VALID: no revisa lo que ya existe (para no frenar la instalación), sí todo lo nuevo
      execute format('alter table public.%I add constraint %I check (%s) not valid', r.tabla, r.nombre, r.regla);
      begin
        execute format('alter table public.%I validate constraint %I', r.tabla, r.nombre);
      exception when check_violation then
        raise notice 'Hay datos antiguos en % que no cumplen %; la regla igual se aplica a lo nuevo', r.tabla, r.nombre;
      end;
    end if;
  end loop;
end $$;

-- ---------- C: permisos de ejecución ----------
do $$
declare f record; con_sesion boolean; internas text[] := array[
  'actualizar_recal_vehiculo','adelantos_del_mes','credito_compra','cuenta_qr_sucursal','devuelto_compra','dia_cerrado',
  'dinero_devuelto','efectivo_esperado','entrar_series','es_mantenimiento','fin_suc','gasto_fijo_mensual','monto_gasto_mes',
  'mover_stock','movimientos_cuenta','movimientos_cuenta_extra','movimientos_cuenta_extra6','movimientos_cuenta_extra7',
  'orden_tiene','pagado_compra','pagado_gasto_fijo','precio_programa_vigente','recalcular_costo_orden','recalcular_total_orden',
  'reparto_sucursal','saldo_caja_chica','saldo_cuenta','socio_de','socio_para_contar','sucursal_vehiculo','exigir',
  'respaldo_formato','respaldo_ultimo_cambio'];
begin
  for f in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' loop
    -- 1) Sin sesión (anon) no se ejecuta nada. Se respeta quién con sesión podía usarla.
    con_sesion := has_function_privilege('authenticated', f.oid, 'execute');
    execute format('revoke execute on function %s from public, anon', f.oid::regprocedure);
    if con_sesion and not (f.proname = any(internas)) then
      execute format('grant execute on function %s to authenticated', f.oid::regprocedure);
    end if;
    -- 2) Funciones internas: solo las llama la propia base (desde otras funciones)
    if f.proname = any(internas) then
      execute format('revoke execute on function %s from authenticated', f.oid::regprocedure);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f.oid::regprocedure);
    end if;
  end loop;
end $$;
-- Lo único que se puede hacer sin sesión: pedir que un socio restablezca la contraseña
grant execute on function public.solicitar_restablecer(text, text) to anon;


-- #####################################################################
-- ###  16_aprobacion_pagos.sql
-- #####################################################################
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


-- #####################################################################
-- ###  17_crear_usuarios.sql
-- #####################################################################
-- =====================================================================
-- GasBol · Archivo 17: crear usuarios desde la app, sin correos de
-- confirmación y sin tocar la configuración de Supabase.
-- Pegar en Supabase → SQL Editor → Run, DESPUÉS del 16. Se puede volver
-- a ejecutar sin problema.
--
-- La cuenta de ingreso se crea directamente en la base (contraseña
-- guardada cifrada, nunca en texto plano) y queda confirmada, así la
-- persona puede entrar de inmediato.
-- =====================================================================

-- Uso interno: crea la cuenta de ingreso (correo + contraseña cifrada)
create or replace function public.crear_cuenta_ingreso(p_correo text, p_clave text, p_nombre text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  uid uuid := gen_random_uuid();
  correo text := lower(btrim(coalesce(p_correo, '')));
  col text;
begin
  if correo !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'El correo "%" no es válido', p_correo; end if;
  if char_length(coalesce(p_clave, '')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres'; end if;
  if exists (select 1 from auth.users where lower(email) = correo) then raise exception 'Ya existe un usuario con el correo %', correo; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', correo,
          extensions.crypt(p_clave, extensions.gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('nombre', nullif(btrim(coalesce(p_nombre, '')), ''), 'email_verified', true),
          now(), now(), '', '', '', '');

  -- Supabase no acepta estas columnas de texto vacías (NULL) al iniciar sesión
  for col in select column_name from information_schema.columns
              where table_schema = 'auth' and table_name = 'users'
                and column_name in ('email_change_token_current', 'phone_change', 'phone_change_token', 'reauthentication_token') loop
    execute format('update auth.users set %I = coalesce(%I, '''') where id = $1', col, col) using uid;
  end loop;

  -- identidad de ingreso por correo (la usa Supabase para iniciar sesión)
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'identities' and column_name = 'provider_id') then
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), uid, uid::text,
            jsonb_build_object('sub', uid::text, 'email', correo, 'email_verified', true, 'phone_verified', false),
            'email', now(), now(), now());
  else
    insert into auth.identities (id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', correo), 'email', now(), now(), now());
  end if;
  return uid;
end $$;
revoke execute on function public.crear_cuenta_ingreso(text, text, text) from public, anon, authenticated;

-- Para la pantalla Administración → Usuarios: solo un socio crea usuarios
create or replace function public.crear_usuario(p_correo text, p_clave text, p_nombre text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid;
begin
  if auth.uid() is null or not public.es_socio() then raise exception 'Solo un socio crea usuarios'; end if;
  uid := public.crear_cuenta_ingreso(p_correo, p_clave, p_nombre);
  insert into public.auditoria (tabla, registro_id, accion, usuario, despues)
  values ('profiles', uid::text, 'crear_usuario', auth.uid(), jsonb_build_object('usuario', lower(btrim(p_correo)), 'nota', 'Usuario creado desde la app'));
  return uid;
end $$;
revoke execute on function public.crear_usuario(text, text, text) from public, anon;
grant execute on function public.crear_usuario(text, text, text) to authenticated;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.crear_cuenta_ingreso(text, text, text), public.crear_usuario(text, text, text) to service_role;
  end if;
end $$;

-- =====================================================================
--  ADMINISTRADOR: se crea solo si todavía no existe
-- =====================================================================
do $$
declare uid uuid;
begin
  if exists (select 1 from public.profiles where es_principal) then
    raise notice 'El administrador principal ya existe: no se crea otro ni se cambia su contraseña.';
    return;
  end if;
  if exists (select 1 from public.profiles) then
    raise exception 'Ya hay usuarios pero ninguno es administrador principal. Pide ayuda antes de seguir.';
  end if;
  -- la cuenta se crea con la contraseña cifrada; el primer usuario queda como socio y administrador principal
  uid := public.crear_cuenta_ingreso(current_setting('gasbol.admin_correo'), current_setting('gasbol.admin_clave'), current_setting('gasbol.admin_nombre', true));
  perform set_config('gasbol.clave_interna', '1', true);
  update public.profiles set debe_cambiar_clave = true, clave_temporal_en = now() where id = uid;
  perform set_config('gasbol.clave_interna', '0', true);
  raise notice 'Administrador creado: %', current_setting('gasbol.admin_correo');
end $$;

-- los datos escritos arriba se borran de esta sesión
select set_config('gasbol.admin_clave', '', false), set_config('gasbol.admin_correo', '', false);

-- ✅ Listo. Si abajo dice "Success", la base de datos quedó instalada.
