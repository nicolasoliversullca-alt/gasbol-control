# GasBol · Control

App de control interno de **GasBol S.R.L.** (taller de gas para vehículos en Bolivia, 2 sucursales:
Mutualista y Satélite Norte). Socios: Delfo (administrador principal) y Miguel. La ayuda **Nicolas**,
que está aprendiendo: hablarle en español simple, paso a paso, separando lo que hace él y lo que hace Claude.

La app ya está **completa** (fases 1 a 6 y archivos 07 a 17). El detalle de cada parte, con sus listas de
pruebas, está en `LEEME.md`.

## Tecnología

- **React + TypeScript + Vite** (`src/`). Armar: `npm ci` y `npm run build` → carpeta `dist`.
- **Supabase** (base de datos, usuarios, archivos). Proyecto propio, separado de otros proyectos.
- **Netlify** publica desde este repositorio (`netlify.toml`: `npm run build`, carpeta `dist`).
  Variables en Netlify: `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (clave pública).
  Si están puestas, `public/config.js` queda vacío.
- Nunca usar ni guardar la clave `service_role` / `secret key`. No subir archivos `.env`.

## Base de datos

- `supabase/01_*.sql` … `17_*.sql`: cada parte. `supabase/INSTALAR_GASBOL.sql` es la unión de todas más
  la creación del administrador. Se rearma con `python3 supabase/armar_instalador.py`.
- Si se cambia un SQL: cambiar el archivo numerado, rearmar `INSTALAR_GASBOL.sql` y decirle a Nicolas que lo
  vuelva a correr en Supabase (se puede repetir sin perder datos). Después de un SQL nuevo, volver a correr el 15.
- **Nunca** subir a GitHub un `INSTALAR_GASBOL.sql` con un correo o contraseña reales escritos arriba.
- Regla de la app: nada se borra, se **anula con motivo**; todo queda en la auditoría.

## Estado (17 de diciembre de 2026)

Hecho:
1. Supabase: proyecto nuevo, Cron activo, `INSTALAR_GASBOL.sql` ejecutado (57 tablas, administrador creado).
2. Código subido a este repositorio.
3. Netlify: proyecto `gasbol-control` (gasbol-control.netlify.app) importado desde este repositorio, con las
   2 variables en "Keys and secrets". Cada publicación gasta unos 15 créditos del plan gratis: juntar cambios
   antes de subir a `main`.

Arreglo 17-dic: el proyecto nuevo de Supabase venía sin permisos para la app (`app_puede_leer = false`);
se agregó la sección 0 de `01_instalacion_fase1.sql` (grants + default privileges) y se rearmó el instalador.

Siguiente:
4. Supabase → Authentication → URL Configuration → Site URL = dirección de Netlify.
5. Primer ingreso (cambiar contraseña), configuración inicial (sucursales, servicios y precios, precios del
   programa, cuentas bancarias, identidad) y crear usuarios.
6. Probar con las listas de `LEEME.md` y corregir lo que falle.

## Forma de trabajar

- Cambios en `src/` o `supabase/`, comprobar que `npm run build` pasa, y subir a GitHub seguido.
- Netlify publica solo cada vez que se sube a `main`.
