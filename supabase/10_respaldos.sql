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
