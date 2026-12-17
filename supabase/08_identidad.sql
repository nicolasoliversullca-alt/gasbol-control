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
