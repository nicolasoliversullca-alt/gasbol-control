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
