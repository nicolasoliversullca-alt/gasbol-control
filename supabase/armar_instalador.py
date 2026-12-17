"""Arma INSTALAR_GASBOL.sql: un solo archivo para pegar en Supabase (todos los archivos 01..17 + el administrador)."""
import glob, os
aqui = os.path.dirname(os.path.abspath(__file__))
partes = sorted(f for f in glob.glob(os.path.join(aqui, '[0-9][0-9]_*.sql')))
CABECERA = r"""-- =====================================================================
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
"""
FINAL = r"""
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
"""
out = [CABECERA]
for f in partes:
    nombre = os.path.basename(f)
    out.append(f"\n\n-- #####################################################################\n-- ###  {nombre}\n-- #####################################################################\n")
    out.append(open(f, encoding='utf-8').read())
out.append(FINAL)
destino = os.path.join(aqui, 'INSTALAR_GASBOL.sql')
open(destino, 'w', encoding='utf-8').write(''.join(out))
print('listo:', destino, sum(len(x) for x in out) // 1024, 'KB,', len(partes), 'archivos')
