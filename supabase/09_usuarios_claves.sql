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
