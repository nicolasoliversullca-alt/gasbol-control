# GasBol S.R.L. · App de control

App web (React + TypeScript + Vite) con Supabase y Netlify. App **independiente del CRM**: tiene su propio proyecto de Supabase.

## ⭐ Instalación desde cero (lo único que hay que hacer)

Todo se resuelve con: **(1) un archivo SQL que se pega una sola vez**, **(2) dos variables** en Netlify. No hace falta crear tablas, ni buckets, ni tocar otras opciones de Supabase.

**En Supabase**
1. Crea un proyecto nuevo (anota la contraseña de la base que te pide; no se usa en la app).
2. Abre `supabase/INSTALAR_GASBOL.sql` con el Bloc de notas. Al principio, entre las comillas simples, escribe **tu correo, tu contraseña (mínimo 8 caracteres) y tu nombre**: serás el administrador principal.
3. En Supabase: **SQL Editor → New query** → pega todo el archivo → **Run**. Abajo debe decir **Success**.
4. **Project Settings → API** (o *Data API / API Keys*): copia el **Project URL** y la **clave pública** (*anon public* o *Publishable key*). Nunca uses la *service_role* ni la *secret key*.

**En Netlify (forma fácil: carpeta ya armada, `GasBol_listo_para_Netlify.zip`)**
5. Descomprime el ZIP. Dentro de la carpeta `subir_a_netlify` abre **`config.js`** con el Bloc de notas y pega, entre las comillas, el Project URL y la clave pública. Guarda.
6. Entra a **app.netlify.com/drop** (con tu cuenta) y **arrastra la carpeta `subir_a_netlify`**. En segundos te da la dirección de la app.
7. Para actualizar más adelante: en tu sitio de Netlify → **Deploys** → arrastra la carpeta nueva (con su `config.js` lleno).

**En Netlify (otra forma: desde el código, con GitHub)**
- Sube la carpeta `gasbol-control` a GitHub y en Netlify **Add new site → Import from Git**. En **Site configuration → Environment variables** agrega `VITE_SUPABASE_URL` (Project URL) y `VITE_SUPABASE_ANON_KEY` (clave pública), y despliega. Netlify arma la app sola (`npm run build`, carpeta `dist`). Con esta forma `config.js` queda vacío.

**Primer ingreso**
8. Abre la dirección de Netlify, entra con tu correo y contraseña. La app te pide cambiar la contraseña (la que escribiste en el SQL deja de servir).
9. Crea a los demás **desde la app**: Administración → Usuarios → **Crear usuario** (rol, sucursal y permisos). La app muestra una contraseña temporal para enviarle por WhatsApp; esa persona la cambia al entrar.

**Archivos e imágenes:** el SQL crea solo los espacios `comprobantes` (privado) e `identidad` (público, para logos). No hay que crear buckets a mano.

**Celular y computadora:** es la misma app; se adapta a la pantalla. En el celular se puede instalar con "Agregar a la pantalla de inicio" y funciona sin Internet.

**Actualizar más adelante:** si llega una versión nueva, vuelve a pegar `INSTALAR_GASBOL.sql` (no hace falta cambiar el correo: si el administrador ya existe, no crea otro ni cambia contraseñas) y vuelve a publicar en Netlify. Nada se borra.

> `INSTALAR_GASBOL.sql` es la unión de los archivos `01` a `17` de la carpeta `supabase/` más la creación del administrador. Se rearma con `python3 supabase/armar_instalador.py`. Las secciones de más abajo explican cada archivo por separado (para quien instaló por partes).

## Qué incluye la Fase 1

- Ingreso con correo y contraseña; menú según el rol (socio, secretaria, técnico, ayudante).
- Usuarios: el socio los crea desde la app, les asigna rol y sucursal, y los activa o desactiva.
- **Permisos por módulo:** para cada usuario, el socio elige módulo por módulo *Sin acceso / Ver / Ver y modificar*. Al elegir el rol se cargan permisos sugeridos que luego se ajustan. Los permisos se aplican también en la base de datos.
- **Administrador principal:** el primer usuario que se crea (Delfo) queda como socio principal. Nadie le puede quitar ese rol ni desactivarlo.
- **Listas** que se registran antes y se eligen en los formularios: cómo nos conoció, tipo de cliente, tipo de kit y tamaño de cilindro (Configuración → Listas).
- Configuración: parámetros (límite de compras, fondo mínimo, días de aviso, hora de cierre, plantilla de WhatsApp), sucursales (tope de caja chica, costo de mano de obra por hora, socio responsable) y servicios con precio, minutos y meses hasta el próximo servicio.
- **Cilindros por vehículo:** uno o varios, cada uno con tamaño, número y su propia recalificación. El vehículo muestra la recalificación del cilindro que vence primero. Un cilindro cambiado se *retira* con motivo (no se borra).
- Clientes y vehículos: búsqueda por placa, nombre o WhatsApp; ficha con próximas fechas y botón de WhatsApp con el mensaje ya escrito; varios vehículos por cliente.
- **Importación desde la plantilla Excel** (`public/plantilla_clientes_gasbol.xlsx`).
- Productos y stock por sucursal con stock mínimo e inventario valorizado.
- Auditoría: todo cambio queda con usuario, fecha y hora. Nada se borra, se anula con motivo.
- Los módulos de las fases 2 a 6 ya tienen su ruta protegida (muestran "Fase X").

## Estructura

```
gasbol-control/
├── netlify.toml               ← build + arreglo de rutas (SPA)
├── public/
│   ├── _redirects             ← respaldo del arreglo de rutas
│   ├── plantilla_clientes_gasbol.xlsx
│   ├── icono.svg · manifest.webmanifest
├── supabase/
│   └── 01_instalacion_fase1.sql   ← pegar UNA vez en el SQL Editor
├── .env.example               ← solo VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY
└── src/
    ├── lib/        supabase.ts (cliente normal + cliente para crear usuarios), formato.ts
    ├── hooks/      useAuth.tsx (sesión, perfil, rol, sucursales)
    ├── routes/     AppRouter.tsx, RutaProtegida.tsx
    ├── components/ Layout, Logo, Modal, Aviso, FormCliente, FormVehiculo, ChipVence…
    ├── pages/      Login, Inicio, Vehiculos, VehiculoDetalle, ImportarClientes, Productos, MiCuenta…
    │   └── admin/  Usuarios, Configuracion, Auditoria
    └── types/      index.ts
```

## Configuración inicial (paso único)

1. Crear un proyecto nuevo en Supabase.
2. **SQL Editor → New query →** pegar todo `supabase/01_instalacion_fase1.sql` → **Run**. Debe decir *Success*.
3. **Authentication → Users → Add user → Create new user:** correo y contraseña de **Delfo**, con *Auto Confirm User* marcado. Al ser el primer usuario, queda automáticamente como **socio y administrador principal**. No hay que hacer nada más en la base de datos.
4. **Authentication → Sign In / Providers → Email:** desactivar **Confirm email**. Así Supabase no envía correos de confirmación al crear usuarios. Su servicio gratuito permite muy pocos correos por hora y bloquearía la creación de usuarios.
5. **Authentication → URL Configuration → Site URL:** poner la dirección de Netlify. Sirve para el botón "Cambio de clave".
6. En Netlify, cargar las dos variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (la *Publishable key*).

El espacio de archivos **`comprobantes`** lo crea el mismo SQL. Si en *Storage* no aparece, créalo a mano con ese nombre exacto y como **privado**.

## Checklist de verificación en Netlify

**Rutas**
- [ ] Abrir `https://TU-SITIO.netlify.app/admin/usuarios` directamente y refrescar (F5): carga el login o la pantalla, **nunca una página en blanco**.
- [ ] Refrescar en `/vehiculos` y en `/admin/configuracion`: siguen cargando.
- [ ] Una dirección inventada (`/xyz`) muestra "Página no encontrada".

**Socio principal (Delfo)**
- [ ] Entrar con Delfo: el menú muestra *Administración* y abajo dice "Socio administrador · principal".
- [ ] *Configuración → Servicios y precios:* cargar los precios base y guardar.
- [ ] *Configuración → Sucursales:* asignar el socio responsable y el costo por hora de cada sucursal.

**Creación de usuarios y roles**
- [ ] *Usuarios → Crear usuario:* crear a **Miguel** como *Socio administrador*. La sesión de Delfo **sigue abierta** después de crearlo.
- [ ] Crear una **secretaria** de la sucursal Mutualista y un **técnico** de la misma sucursal.
- [ ] Cerrar sesión → entrar como la secretaria: ve *Clientes y vehículos* y *Productos y stock*, pero **no** ve *Administración*, *Compras* ni *Reportes*.
- [ ] Como secretaria, escribir en la barra `/admin/usuarios`: aparece "Sin permiso".
- [ ] Como secretaria, en *Productos y stock* solo aparece la columna de **su** sucursal y no puede editar.
- [ ] Cerrar sesión → entrar como el técnico: solo ve *Inicio* y *Órdenes de trabajo* (Fase 2).
- [ ] Entrar como Miguel → *Usuarios:* el rol de Delfo no se puede cambiar.
- [ ] Editar a la secretaria y dejar *Clientes y vehículos* en **Ver** → al entrar como ella, ve la lista y las fichas pero no aparecen los botones de crear, editar ni importar.
- [ ] Ponerle **Sin acceso** a *Productos y stock* → desaparece del menú y, si escribe `/inventario`, aparece "Sin permiso".
- [ ] Desactivar un usuario de prueba → ese usuario ya no puede ver nada al entrar.

**Clientes**
- [ ] *Configuración → Listas:* agregar un tamaño de cilindro nuevo → aparece de inmediato en el formulario *Nuevo cliente y vehículo*.
- [ ] Registrar un vehículo con **dos cilindros**, uno con *Última recalificación* y otro sin ella → cada uno muestra su propia próxima recalificación, y en la lista sale la más cercana.
- [ ] En la ficha, editar un cilindro y cambiar su fecha de recalificación → la próxima se recalcula.
- [ ] *Clientes y vehículos → Importar Excel:* subir la plantilla llena. Las filas con problemas se marcan en rojo y no se importan.
- [ ] Buscar una placa importada: abre su ficha con las fechas del próximo mantenimiento y de la próxima recalificación.
- [ ] El botón **WhatsApp** abre el chat del cliente con el mensaje ya escrito.
- [ ] Como socio, anular un vehículo con motivo → aparece en *Auditoría* como "anular".

> **Si ya habías pegado una versión anterior del SQL:** vuelve a pegar el archivo completo y ejecútalo. Está hecho para poder repetirse sin borrar datos: agrega las listas y el tamaño de cilindro.

---

# Fase 2 — Taller y caja

## Qué incluye
- **Órdenes de trabajo:** el formulario tiene cinco pasos:
  1. **Cliente y vehículo:** buscar uno existente (placa, nombre o WhatsApp) o crear uno nuevo sin salir de la orden.
  2. **Servicios:** se marcan uno o varios.
  3. **Productos que se le venden:** cilindros, kits o accesorios, con su precio.
  4. **Precio:** se suma solo. Si el cliente deja un **pago a cuenta**, se anota aquí (monto y forma) y queda registrado en la caja junto con la orden.
  5. **Técnico y observaciones.**
- **Precios del programa** (Configuración → Precios del programa):
  - Cada servicio tiene su precio total y lo que paga el programa, con una fecha *vigente desde*.
  - Cuando el gobierno cambia los precios, se carga uno nuevo con su fecha. Las órdenes toman el precio vigente el día que se reciben y el historial queda guardado.
  - En las órdenes del programa esos precios no se cambian a mano.
  - Estados: Recibido → En trabajo → Terminado → Cobrado (o Enviado al programa) → Entregado.
  - **Recalificación:** se eligen los cilindros que se recalifican. Al terminar, se actualiza la fecha **solo de esos cilindros**.
  - **Mantenimiento:** al terminar, se actualiza la fecha del último mantenimiento y se calcula el próximo.
- **Venta de mostrador:** sin placa, con cliente opcional. Los productos descuentan stock.
- **Repuestos:** se eligen del inventario y el stock baja solo. Si se anulan, vuelven al stock. Todo queda en *movimientos de inventario*.
- **Técnico y ayudante (en el celular):**
  - Ven **solo sus órdenes y sin montos**.
  - El técnico empieza y termina el trabajo.
  - Los dos anotan los repuestos y las observaciones.
- **Cobros:**
  - Siempre dentro de una orden, en efectivo, QR o depósito. La app decide si es adelanto, saldo o pago total.
  - No se puede cobrar más que el saldo.
  - Al quedar pagada, la orden pasa sola a *Cobrado*.
  - No se entrega si el cliente debe algo.
- **Caja chica:** tiene un tope por sucursal y cada gasto lleva foto. No se puede gastar más del saldo ni reponer por encima del tope.
  - Al **reponer** se elige de dónde sale el dinero: del efectivo de la caja, de la cuenta QR o lo trae un socio.
- **Pagos del día:**
  - Son los pagos hechos **con el efectivo de la caja** o **desde la cuenta QR** de la sucursal (proveedores, servicios, adelantos…).
  - Cada uno lleva foto del comprobante.
  - No se puede pagar más del efectivo que hay en caja ni más del saldo de la cuenta QR.
- **Cuadro de la caja** (arriba en *Caja*): 3 columnas × 4 filas.
  - **Efectivo (verde):** saldo inicial + efectivo cobrado − pagos en efectivo = saldo final. Los pagos en efectivo incluyen los pagos, los depósitos al banco y las reposiciones de caja chica hechas con efectivo.
  - **QR (celeste):** saldo inicial + QR cobrado − pagos en QR = saldo final.
  - **Caja chica (durazno):** saldo inicial − gastado + reposición = saldo final.
- **Cuentas bancarias** (Configuración → Cuentas bancarias):
  - Hay una **cuenta QR por sucursal**, la **cuenta del programa** y la **cuenta de ahorro (utilidades)**.
  - Cada una lleva un saldo inicial y la fecha desde la que la app lleva su saldo.
  - Los cobros por QR entran solos a la cuenta QR de su sucursal. En los depósitos (de clientes o de efectivo de la caja) se elige la cuenta.
  - Las transferencias, retiros e ingresos entre cuentas los registra un socio. Por ejemplo, pasar utilidades de una cuenta QR a la de ahorro.
  - Se ven en *Caja → Cuentas del banco*. El socio ve todas las cuentas y el total; cada sucursal ve solo su cuenta QR.
- **Depósitos al banco:** el efectivo que se deposita sale de la caja del día y entra a la cuenta elegida.
- **Cierre diario con doble firma:**
  - La app muestra dos saldos:
    - **Saldo en efectivo:** lo que quedó del día anterior + el efectivo cobrado − los depósitos.
    - **Saldo de la cuenta QR de la sucursal:** el saldo de ayer + lo que entró hoy − lo que salió.
  - Opcionalmente se anota el saldo QR que muestra la app del banco, y una diferencia también pide explicación.
  - La secretaria anota lo contado. Si hay diferencia, debe explicarla, y firma.
  - Después firma un socio, que debe ser **otra persona**. El socio también puede devolver el cierre.
  - Con el día firmado, esa sucursal no admite más movimientos ese día: cobros, pagos, depósitos ni caja chica.
- **Anulaciones:** solo un socio anula órdenes, cobros y movimientos de caja, y siempre con motivo. Todo queda en la auditoría.
- **Rendición de caja chica en PDF** (*Caja → Caja chica*):
  - **📄 Rendición de gastos (antes de reponer):** lista todos los gastos desde la última reposición, para justificar la reposición.
  - **PDF rendición** en cada reposición: los gastos que justificaron esa reposición.
  - Contenido: el logo, el nombre del reporte, la sucursal, la fecha y el período; un resumen (fondo, saldo al inicio, total gastado, saldo antes de reponer y monto a reponer o repuesto); el detalle de cada gasto con su total; las firmas al pie ("Rendido por" y "Revisado y aprobado por", del socio); y un **anexo con las fotos de los comprobantes**.
- **Reporte PDF del cierre:**
  - Contenido: el logo, el nombre del reporte, la sucursal y la fecha; los saldos de efectivo, QR y caja chica; el arqueo con sus diferencias y la explicación; el detalle de cobros, pagos, depósitos y caja chica; y al pie las firmas de quien hizo el cierre y del socio que lo aprobó, con la fecha y hora en que firmaron en la app.
  - Se descarga desde *Caja → Cierre del día*, con el botón del cierre de hoy o con "PDF" en cualquier cierre anterior.
  - Si todavía falta la firma del socio, el PDF lo indica arriba.
  - **Logo:** para usar el logo real, copia el archivo como `public/logo-gasbol.png` antes de publicar. Si no está, el PDF dibuja "GasBol" en rojo y negro.

## Instalación (paso único de esta fase)
1. Supabase → **SQL Editor** → pegar todo `supabase/02_fase2.sql` → **Run**. Debe ejecutarse después de `01_instalacion_fase1.sql`.
2. Subir el código nuevo y dejar que Netlify vuelva a publicar.

## Checklist de la Fase 2 en Netlify
- [ ] Como socio: *Configuración → Precios del programa*. Cargar el precio de *Recalificación* (total y lo que paga el programa) vigente desde hoy.
- [ ] Como secretaria: *Órdenes → + Nueva orden → + Nuevo cliente*. Crear un cliente con su vehículo; queda elegido en la orden.
- [ ] Marcar *Mantenimiento* y *Regulado*, agregar un producto vendido y revisar que el total sume todo. Asignar al técnico y abrir la orden.
- [ ] Abrir otra orden marcando *El cliente deja un pago a cuenta* (ej. Bs 50 por QR): en la orden aparece como "Pago a cuenta" con el saldo pendiente, y en *Caja → Cobros de hoy* figura el pago.
- [ ] Nueva orden con la pestaña **Programa del gobierno** y *Recalificación*: el precio sale de la tabla y no se puede cambiar. Un servicio sin precio del programa no deja abrir la orden.
- [ ] Como técnico, en el celular: aparece en *Mis trabajos*. Toca **Empezar trabajo**, agrega un repuesto y toca **Marcar terminado**. No debe ver ningún precio.
- [ ] En *Productos y stock*, el stock de ese repuesto bajó.
- [ ] En la ficha del vehículo, el último mantenimiento quedó con la fecha de hoy y el historial muestra la orden.
- [ ] En la orden: *Registrar cobro* con la mitad del precio, que queda como "Adelanto". Luego cobrar el resto: pasa sola a **Cobrado** y se puede **Entregar**.
- [ ] Intentar cobrar más que el saldo: la app no lo permite.
- [ ] Orden de **recalificación** de un vehículo con 2 cilindros, marcando solo el cilindro 2. Al terminarla, en la ficha cambia solo la fecha del cilindro 2.
- [ ] Orden del **programa**: el cliente paga su parte, *Enviar al programa* y luego *Entregar*.
- [ ] *Caja → Caja chica → Reponer* eligiendo *Del efectivo de la caja*, y luego un gasto **con foto**. Sin foto no deja registrarlo.
- [ ] *Caja → Pagos del día → + Pago en efectivo* (con foto). En el cuadro, "Pagos en efectivo de hoy" sube y "Saldo final en efectivo" baja.
- [ ] *+ Pago por QR*: baja el saldo final en QR. Intentar pagar más de lo que hay: no lo permite.
- [ ] Revisar las cuentas del cuadro: saldo inicial + cobrado − pagos = saldo final (efectivo y QR), y saldo inicial − gastado + reposición = saldo final (caja chica).
- [ ] Como socio: *Configuración → Cuentas bancarias*. Revisar que existan *QR Mutualista*, *QR Satélite Norte*, *Cuenta del programa* y *Cuenta de ahorro*. Poner a cada una su banco, su saldo inicial real y la fecha de hoy.
- [ ] Cobrar una orden por **QR**: en *Caja → Cuentas del banco*, el saldo de la cuenta QR de esa sucursal sube.
- [ ] Registrar un pago por **depósito** eligiendo la *Cuenta del programa*: entra a esa cuenta, no a la QR.
- [ ] Como socio: *Caja → Cuentas del banco → + Transferencia*, de la QR de una sucursal a la de ahorro. Los dos saldos cambian.
- [ ] Como secretaria: en *Cuentas del banco* solo aparece la cuenta QR de su sucursal y no hay botón de transferencia.
- [ ] *Caja → Cierre del día*: aparecen las tarjetas **Efectivo** y **QR**. Contar un monto distinto y poner un saldo QR del banco distinto: pide explicación. Firmar.
- [ ] Intentar registrar otro cobro ese día en esa sucursal: no lo permite.
- [ ] *Caja → Caja chica*: tocar **📄 Rendición de gastos (antes de reponer)**. El PDF lista los gastos desde la última reposición, con total, firmas y fotos de los comprobantes.
- [ ] Después de firmar, tocar **📄 Descargar PDF**. El PDF muestra el logo, la fecha, los saldos, el detalle y las firmas. Imprimirlo.
- [ ] Entrar como socio: en *Caja* aparece "Cierres esperando tu firma". Firmar. El socio no puede firmar un cierre que hizo él mismo.

### Clasificación de gastos (agregado a la Fase 2)
- Configuración → **Gastos**: grupos de gasto y sus conceptos (producto o servicio). Viene cargada una clasificación inicial que se puede editar, desactivar o ampliar.
- Cada gasto de caja chica, pago en efectivo y pago por QR pide **grupo y concepto**; se ve en las listas de caja y en los PDF (rendición de caja chica con total por grupo).
- Checklist: [ ] crear un grupo y un concepto nuevos · [ ] registrar un gasto de caja chica eligiendo grupo y concepto · [ ] sin concepto, la app no deja guardar · [ ] el PDF de caja chica muestra el total por grupo.

# Fase 3 — Costos y clientes

## Qué incluye
- **Mano de obra por servicio** (Bs fijos), en Costos → Mano de obra y en Configuración → Servicios. Cada orden guarda el valor del día en que se abrió.
- **Ganancia de cada orden** = precio − costo de productos (usados y vendidos) − mano de obra. Se ve en la orden (solo socios).
- **Gastos fijos mensuales** por sucursal o generales (se reparten entre las sucursales), con historial cuando cambia el monto.
- **Punto de equilibrio diario**: semáforo en el Inicio del socio y en Costos → Hoy (mantenimientos del día frente al mínimo, ganancia del día frente al gasto fijo del día).
- **Ganancia del mes** por servicio y por orden, con resultado del mes (ganancia − gastos fijos).
- **Por avisar**: lista diaria de mantenimientos y recalificaciones por vencer (días de anticipación en Configuración) y vencidos del último año; botón de WhatsApp con la plantilla llena; registro del resultado (avisado, agendó, no responde, ya no tiene el vehículo) y fecha para volver a avisar; resumen del mes (avisados, agendaron, volvieron al taller).

## Instalación (paso único de esta fase)
1. Supabase → **SQL Editor** → pegar todo `supabase/03_fase3.sql` → **Run** (después de la fase 1 y 2). Se puede volver a ejecutar sin perder datos.

## Checklist de la Fase 3 en Netlify
- [ ] Socio: Costos → Mano de obra: poner el costo de mano de obra de cada servicio y los días trabajados al mes de cada sucursal.
- [ ] Socio: Costos → Gastos fijos: cargar alquiler, sueldos, servicios básicos… (por sucursal o generales).
- [ ] Abrir y terminar una orden de mantenimiento: en la orden el socio ve la ganancia; en el Inicio el semáforo se actualiza.
- [ ] Costos → Ganancia del mes muestra la orden con su ganancia.
- [ ] Secretaria: Por avisar muestra solo su sucursal; botón WhatsApp abre el mensaje lleno; al anotar "Agendó" el cliente sale de la lista.
- [ ] "No responde" con fecha de volver a avisar: el cliente vuelve a aparecer ese día.
- [ ] Un vehículo que está en el taller (orden no entregada) no aparece en Por avisar.
- [ ] La secretaria no ve Costos y ganancia en el menú.

# Fase 4 — Dinero que entra y sale

## Qué incluye
- **Programa del gobierno**: órdenes terminadas para enviar, cobros por cobrar con días de espera (en rojo más de 30), observaciones y reenvíos, documentos, y **registro del pago del programa** (una transferencia puede pagar varias órdenes; el dinero entra a la cuenta elegida). Una orden del programa pasa a "cobrada" solo con ese pago. El socio puede anular un pago mal registrado.
- **Compras** a proveedores: de inventario (productos, cantidades y costos) o de gasto (grupo y concepto). Desde el límite de Configuración necesitan a los **dos socios**; debajo basta uno (si la registra un socio, ya queda aprobada). Al **recibir** la mercadería se suma al stock y se actualiza el costo. Lista de proveedores.
- **Pagos a proveedores y de gastos fijos** (solo socios): desde una cuenta del banco (baja su saldo) o marcando que ya se pagó por la caja.
- **Gastos fijos** del mes: vence, pagado, pendiente o vencido; cada gasto fijo tiene su **día de pago**.
- **Flujo de caja de 4 semanas**: saldo de hoy (bancos + efectivo) + cobros esperados del programa + cobros a clientes estimados − gastos fijos − compras. Avisa la **semana corta** si baja del fondo mínimo.
- Inicio del socio: saldo más bajo de las 4 semanas, por cobrar al programa y compras por aprobar.

## Instalación (paso único de esta fase)
1. Supabase → **SQL Editor** → pegar todo `supabase/04_fase4.sql` → **Run** (después de las fases 1, 2 y 3). Se puede volver a ejecutar sin perder datos.
2. Configuración → Parámetros: revisar **límite de compra para doble aprobación**, **fondo mínimo** y **días que tarda el programa en pagar**.
3. Costos → Gastos fijos (o Gastos fijos → Lista): poner el **día de pago** de cada gasto fijo.

## Checklist de la Fase 4 en Netlify
- [ ] Terminar una orden del programa → Programa → "Listas para enviar" → marcar enviada con la fecha real.
- [ ] Marcarla "Observado" con una nota y luego "Reenviado"; subir un documento.
- [ ] Socio: marcar dos órdenes y registrar un pago del programa → las órdenes quedan cobradas y la Cuenta del programa sube.
- [ ] Una orden del programa no se puede pasar a "cobrada" a mano.
- [ ] Socio 1 registra una compra mayor al límite → queda "por aprobar, falta el 2.º socio"; el mismo socio no puede aprobarla otra vez; el otro socio la aprueba.
- [ ] Recibir una compra de inventario → el stock de la sucursal sube.
- [ ] Pagar una compra desde una cuenta → baja el saldo de la cuenta; no deja pagar más de lo que falta.
- [ ] Gastos fijos → Pagos del mes → registrar pago "ya se registró en la caja" → queda pagado.
- [ ] Flujo de caja muestra las 4 semanas y avisa si una baja del fondo mínimo.
- [ ] La secretaria ve el Programa solo de su sucursal y no ve Flujo de caja ni Gastos fijos.

# Fase 5 — Inventario

## Qué incluye
- **Stock protegido**: la cantidad ya no se cambia a mano. Solo cambia con órdenes, ventas, compras recibidas, traspasos, ajustes aprobados y el conteo mensual. El socio sigue definiendo el **stock mínimo**.
- **Ajustes** (roturas, devoluciones, stock inicial): los pide quien tiene Inventario › Modificar; los aprueba un socio. Si lo registra un socio, se aplica al momento.
- **Traspasos entre sucursales**: al enviar, el stock sale del origen; al recibir, entra al destino. El socio puede anular uno que no llegó.
- **Conteo físico mensual cruzado**: cada mes cada sucursal la cuenta el socio responsable de la otra (se puede reasignar). Se puede contar sin ver el sistema, guardar avance y cerrar. Al cerrar, el stock queda igual a lo contado y queda la diferencia en cantidad y en Bs (con explicación obligatoria si hay diferencia).
- **Cilindros y equipos por número de serie**: se sigue cada unidad (en stock, en traspaso, salió en la orden N°, dada de baja). En una orden solo se puede usar una unidad que esté en esa sucursal; la compra pide las series al recibir.
- **Movimientos (kardex)** por producto y sucursal.
- **Importar productos desde Excel** con stock inicial (plantilla incluida).

## Instalación (paso único de esta fase)
1. Supabase → **SQL Editor** → pegar todo `supabase/05_fase5.sql` → **Run** (después de las fases 1 a 4). Se puede volver a ejecutar sin perder datos.
2. Configuración → Sucursales: elegir el **socio responsable** de cada sucursal (así se asigna el conteo cruzado).
3. Si las secretarias van a enviar y recibir traspasos o pedir ajustes: Usuarios → Inventario → **Modificar**.

## Checklist de la Fase 5 en Netlify
- [ ] Inventario › Importar Excel con la plantilla → productos y stock inicial cargados.
- [ ] Intentar cambiar la cantidad de stock: ya no hay casilla; solo "Ajuste".
- [ ] Secretaria pide un ajuste → queda "por aprobar"; el socio lo aprueba y el stock cambia.
- [ ] Cargar el stock inicial de un cilindro con sus números de serie (ajuste de socio, "stock inicial").
- [ ] Traspaso de Mutualista a Satélite: baja en Mutualista al enviar; sube en Satélite al recibir (lo recibe la secretaria de Satélite).
- [ ] En una orden de Mutualista, intentar usar un cilindro que está en Satélite → la app lo impide.
- [ ] Conteo del mes: Delfo ve "te toca contar" Mutualista; cuenta, deja una diferencia, escribe la explicación y cierra → el stock queda igual a lo contado y aparece el faltante en Bs.
- [ ] Movimientos muestra cada entrada y salida con su origen.

# Fase 6 — Gestión (la app queda completa)

## Qué incluye
- **Personal**: lista por sucursal con puesto, sueldo, fecha de ingreso y **hoja de funciones**.
- **Adelantos de sueldo**: desde la caja (efectivo o QR, con foto del recibo firmado; quedan también como pago en la caja del día) o desde una cuenta del banco (solo socios). Los adelantos del mes no pueden pasar el sueldo.
- **Sueldos de fin de mes**: líquido = sueldo + bonos − descuentos − adelantos; registro del pago (desde una cuenta o solo marcar) y **planilla en PDF** con columna para firmar.
- **Metas mensuales** por sucursal (ventas, mantenimientos, conversiones, recalificaciones) con barra de avance y proyección a fin de mes. Se pueden copiar las del mes anterior.
- **Alertas** para cada persona: cierre pendiente, cierre esperando firma, diferencia de caja, compra y ajustes por aprobar, stock bajo, día debajo del punto de equilibrio, conteo del mes, traspasos por recibir, clientes por avisar (secretaria), semana corta de dinero y programa atrasado (socio principal). Contador en el menú y aviso en el Inicio.
- **Reportes**: panel de la **reunión mensual de socios** (PDF y Excel) y Excel de ventas por servicio y técnico, gastos del mes, estado del programa, inventario valorizado y cierres de caja.

## Instalación (paso único de esta fase)
1. Supabase → **SQL Editor** → pegar todo `supabase/06_fase6.sql` → **Run** (después de las fases 1 a 5). Se puede volver a ejecutar sin perder datos.
2. Personal: cargar a cada persona con su sueldo y hoja de funciones.
3. Metas: definir las metas del mes de cada sucursal.

## Checklist de la Fase 6 en Netlify
- [ ] Cargar una persona con hoja de funciones; verla desde "Hoja de funciones".
- [ ] Secretaria registra un adelanto en efectivo con foto → aparece en Personal y como pago en la Caja del día.
- [ ] Un adelanto que pase el sueldo del mes → la app lo impide.
- [ ] Socio: Sueldos de fin de mes → poner un bono → Pagar desde una cuenta → la cuenta baja; descargar la planilla en PDF.
- [ ] Definir metas → el Inicio muestra la barra "Ventas del mes frente a la meta".
- [ ] Alertas: aparecen con contador en el menú; "Marcar atendida" la oculta.
- [ ] Reportes → Reunión de socios → descargar el PDF; Descargar reportes → bajar cada Excel.

# Mejoras financieras (archivo 07)

## Qué incluye
- **Compras por factura**: N° y fecha de factura, descuentos por producto y general, al contado o **a crédito** con vencimiento. La app separa el **crédito fiscal (IVA 13 %)** y la base. Factura repetida del mismo proveedor: la app la rechaza.
- **Costo promedio ponderado**: al recibir mercadería, el costo del producto = (stock anterior × costo anterior + cantidad comprada × costo de compra) ÷ stock nuevo. Con factura, el costo va sin el 13 % (se puede cambiar en Configuración). Queda un historial de costos.
- **Proveedores**: razón social, NIT, dirección, teléfono, contacto, correo, condición de pago (contado o crédito y días), estado, saldo y vencido, e historial de compras, pagos y devoluciones.
- **Cuentas por pagar**: saldos con pagos parciales, notas de crédito, vencimiento y antigüedad (por vencer, 1-30, 31-60, 61-90, más de 90 días).
- **Cuentas por cobrar**: saldos de clientes (incluye **ventas a crédito** autorizadas por un socio o Contabilidad, que se pueden entregar con saldo) y lo que debe el **programa del gobierno**, con antigüedad.
- **Devoluciones**: de clientes (en la orden: el producto vuelve al stock si está bien; el dinero se rebaja del saldo, sale de la caja con recibo firmado o del banco) y a proveedores (en Compras: sale del stock; nota de crédito que rebaja la deuda o dinero al banco). Se anulan con motivo y todo vuelve a como estaba.
- **Impuestos**: precios con IVA 13 % e IT 3 % incluidos. Cada orden se marca "con factura" y la app separa los impuestos. Reporte de débito fiscal, crédito fiscal, IT y estimado a pagar (**lo valida el contador**). Tasas en Configuración.
- **Presupuesto vs real** por grupo de gasto (gastos fijos + presupuesto adicional para gastos variables) y **monto real** de cada gasto fijo del mes.
- **Gastos compartidos**: los gastos generales se reparten entre sucursales con un dato real (lo vendido, las unidades vendidas o los gastos propios de cada sucursal), nunca un porcentaje a mano.
- **Rentabilidad y reportes**: estado de resultados, rentabilidad y **rankings** por producto, servicio, cliente, programa/particular, técnico, sucursal u orden, con **utilidad bruta** y **utilidad después de gastos** por separado (gastos asignados según unidades vendidas), evolución por mes y flujo de dinero real. Periodos mensual, trimestral, semestral, anual o fechas a elección, comparando con el periodo anterior o el mismo del año anterior (variación en Bs y %). Columnas a elegir, Excel y PDF.
- **Puestos**: Gerencia, Contabilidad, Compras, Ventas y Encargado de sucursal (cargan permisos sugeridos que el socio ajusta). Gerencia y Contabilidad ven los reportes financieros de las dos sucursales. Todo queda en la auditoría.
- Nada se carga dos veces: las finanzas salen de las órdenes, cobros, programa, compras, pagos, caja y sueldos que ya existen.

## Instalación (paso único)
1. Supabase → **SQL Editor** → pegar estos archivos actualizados, en orden: `02_fase2.sql`, `03_fase3.sql`, `04_fase4.sql`, `05_fase5.sql`, `06_fase6.sql` (traen pequeños ajustes) y después **`07_finanzas.sql`** → **Run** cada uno. No se pierden datos.
2. Configuración → Parámetros: revisar IVA 13 %, IT 3 %, costo de lo comprado con factura, cómo repartir gastos generales y días de crédito a clientes.
3. Compras → Proveedores: completar la ficha de cada proveedor (condición de pago y días de crédito).
4. Usuarios: si hay personas de Contabilidad, Gerencia, etc., elegirles el **Puesto**.

## Pruebas obligatorias en Netlify
1. [ ] **Compra con factura a crédito**: 10 unidades a Bs 870 con Bs 100 de descuento → total Bs 8.600, crédito fiscal Bs 1.118, base Bs 7.482. Repetir el mismo N° de factura → la app lo rechaza.
2. [ ] **Costo promedio**: recibir la compra → en Inventario el costo cambia al promedio (no al último precio).
3. [ ] **Cuentas por pagar**: la compra aparece en Finanzas → Por pagar; pagar una parte → baja el saldo; intentar pagar más del saldo → la app lo impide.
4. [ ] **Devolución a proveedor**: en Compras → Devolver 2 unidades con nota de crédito → baja el stock y baja lo que se debe.
5. [ ] **Venta a crédito**: una venta sin cobrar no se puede entregar; un socio autoriza crédito en la orden → se entrega con saldo y aparece en Por cobrar; un cobro parcial lo baja.
6. [ ] **Devolución de cliente**: en la orden → Registrar devolución de 1 producto que vuelve al stock → sube el stock y baja el saldo. Devolver más dinero del cobrado → la app lo impide.
7. [ ] **Impuestos**: marcar la orden con factura → aparecen los impuestos en la orden y en Finanzas → Impuestos.
8. [ ] **Presupuesto**: cargar un presupuesto adicional y un monto real de luz → Presupuesto vs real muestra la diferencia en Bs y %.
9. [ ] **Reparto de gastos**: Rentabilidad → elegir una sucursal → los gastos generales aparecen repartidos (sumando las dos sucursales da el total).
10. [ ] **Rentabilidad**: la suma de "utilidad después de gastos" de todos los productos y servicios es igual a la utilidad operativa del estado de resultados.
11. [ ] **Periodos**: cambiar a trimestral y comparar con el año anterior → aparecen las variaciones; descargar Excel y PDF.
12. [ ] **Permisos y auditoría**: un usuario con puesto Contabilidad ve Finanzas y Rentabilidad de las dos sucursales; un técnico no ve nada de esto; anular una devolución deja el motivo en Auditoría.

# Identidad corporativa y diseño (archivo 08)

## Qué incluye
- **Diseño nuevo**: recuadros, tarjetas, tablas, menú y ventanas con fondo **50 % transparente** y efecto de vidrio esmerilado (las letras, cifras e iconos no pierden contraste). Sombras suaves, bordes redondeados y sensación de profundidad.
- **Botones 3D**: con volumen, se elevan al pasar el cursor y se hunden al presionar. Se distinguen: principal (color de la empresa), secundario (claro), peligro (anular) y deshabilitado.
- **Iconos** de una sola biblioteca (Lucide) en el menú, en el título de cada pantalla y en los botones (nuevo, guardar, anular, pagar, Excel, PDF, devolver, etc.).
- **Configuración de identidad corporativa** (Administración, solo socios):
  - Datos de la empresa: nombre, razón social, NIT, dirección, celular, correo, lema y otros datos (registro, licencia…). Se usan en los encabezados y pies de todos los PDF y en la pantalla de ingreso.
  - Logotipos: principal, horizontal y para fondos oscuros (menú). PNG, JPG o SVG (los SVG se limpian automáticamente), vista previa antes de guardar, nunca se deforman.
  - Colores corporativos: agregar, editar y eliminar los que quieran, con selector visual o código HEX, nombre y uso (botones, menú, encabezados, iconos, bordes, destacados, éxito, aviso, peligro, gráficos). Vista previa con control de contraste; si un color no se lee bien, la app lo oscurece solo para el texto.
  - Fondo de pantalla corporativo: subir, ver antes de guardar, cubrir / contener / tamaño original y posición.
- **Fondo personal**: al entrar por primera vez, cada usuario puede elegir su propio fondo (o "Ahora no"). Se cambia en **Mi cuenta**. Solo afecta su pantalla; si no elige, ve el de la empresa. En **Usuarios**, un socio puede "Restablecer fondo".
- **Adaptable**: en celular y tablet el menú se abre con ☰, los botones y campos son más grandes para el dedo, las pestañas se deslizan y las tablas se desplazan de lado.

## Instalación (paso único)
1. Supabase → **SQL Editor** → pegar `supabase/08_identidad.sql` → **Run** (después del 07). Crea solo el espacio de imágenes "identidad" (público: el logo se ve en la pantalla de ingreso). Se puede volver a ejecutar.
2. Publicar en Netlify la nueva versión (el zip).
3. Entrar como socio → Administración → **Identidad corporativa** → cargar datos, logos, colores y fondo.

## Pruebas en Netlify
- [ ] Identidad → Datos: guardar NIT y dirección → descargar un PDF (por ejemplo, el estado de resultados) y ver los datos en el encabezado.
- [ ] Logotipos: subir el logo principal y el de fondo oscuro → vista previa antes de guardar; al guardar, el menú y la pantalla de ingreso muestran el logo sin deformarse.
- [ ] Colores: cambiar el color principal → Guardar → botones, pestañas y enlaces cambian en toda la app. Poner dos colores con el mismo uso → la app avisa.
- [ ] Fondo: subir una imagen → se ve detrás de todas las pantallas y los recuadros se leen bien.
- [ ] Crear un usuario nuevo y entrar con él → aparece la bienvenida para elegir su fondo; al guardar, solo cambia su pantalla.
- [ ] Usuarios → "Restablecer fondo" a ese usuario → vuelve a ver el de la empresa.
- [ ] Una secretaria no ve "Identidad corporativa" en el menú.
- [ ] Abrir la app en el celular: menú con ☰, botones cómodos, tablas que se deslizan.

# Usuarios y contraseñas (archivo 09)

## Qué incluye
- **Crear usuario**: el socio escribe nombre, correo, WhatsApp, rol, sucursal y módulos. El sistema **genera la contraseña temporal** (ej.: `KmTr-4829-pWxe`) y muestra:
  - **Enviar por correo**: abre Gmail con el mensaje ya escrito (usuario, contraseña y enlace a la app). Solo se presiona Enviar.
  - **Enviar por WhatsApp**: abre WhatsApp con el mismo mensaje al número de la persona.
  - Copiar mensaje / copiar contraseña.
- **Primer ingreso**: quien entra con una contraseña temporal no puede usar la app hasta elegir la suya (mínimo 8 caracteres, con letras y números, distinta a la temporal).
- **Olvidé mi contraseña**: botón en la pantalla de ingreso. Deja un pedido que el socio ve en **Usuarios** (y con un número rojo en el menú). Con **Restablecer** se genera una nueva contraseña temporal y se envía igual, por correo o WhatsApp. Al entrar, la persona la cambia otra vez.
- También hay **Restablecer contraseña** al lado de cada usuario. La del administrador principal solo la cambia él (en Mi cuenta).
- Seguridad: la contraseña temporal se muestra una sola vez; el pedido de "Olvidé mi contraseña" no revela si un correo tiene cuenta; hay límites contra abusos; todo queda en la auditoría.

## Instalación (paso único)
1. Supabase → **SQL Editor** → pegar `supabase/09_usuarios_claves.sql` → **Run** (después del 08). Se puede volver a ejecutar.
2. Publicar en Netlify la nueva versión.
3. Comprobar que en **Authentication → Sign In / Providers → Email** siga desactivado **Confirm email** (ya se hizo en la Fase 1).

## Pruebas en Netlify
- [ ] Usuarios → Crear usuario (sin escribir contraseña) → aparece la contraseña temporal → "Enviar por correo" abre Gmail con el mensaje listo; "Enviar por WhatsApp" abre el chat.
- [ ] Entrar con ese usuario y la temporal → la app obliga a elegir una contraseña nueva; con una corta o igual a la temporal no deja.
- [ ] Cerrar sesión y entrar con la contraseña nueva → entra directo.
- [ ] En el ingreso, "Olvidé mi contraseña" → escribir el correo → el socio ve el pedido en Usuarios (número rojo en el menú) → Restablecer → enviar → la persona entra con la nueva temporal y la cambia.
- [ ] Una secretaria no puede restablecer contraseñas.

Nota: "Enviar por correo" usa el Gmail que esté abierto en ese navegador (si no hay sesión de Gmail, primero pide entrar).

# Respaldos y restauración (archivo 10)

## Qué incluye
- **Copia nocturna en el servidor**: todas las noches a las 23:00 (hora de Bolivia) Supabase guarda una copia completa, aunque nadie tenga la app abierta. Si no hubo cambios desde la anterior, no repite. Se guardan las últimas 30.
- **Carpeta en la computadora del socio** (Google Chrome o Microsoft Edge de escritorio):
  - Administración → **Respaldos** → *Seleccionar carpeta* abre el explorador de archivos (Windows, Mac o Linux). La app puede crear adentro "Respaldos GasBol", comprueba que se pueda escribir y la recuerda en esa computadora.
  - Al abrir la app: baja a la carpeta las copias nocturnas que falten y, si pasaron 24 horas, hace un respaldo en segundo plano (no interrumpe el trabajo). Vuelve a revisar cada 10 minutos.
  - Al cerrar la pestaña sin un respaldo al día de hoy (o con cambios después del último), la app empieza uno y el navegador pregunta "¿Salir del sitio?": hay que elegir quedarse hasta que termine. (El navegador no deja impedir el cierre por completo; por eso existe la copia nocturna del servidor.)
  - Se conservan los 30 ZIP más nuevos; nunca se tocan otros archivos de la carpeta.
- **Cada respaldo** es `GasBol_Respaldo_AAAA-MM-DD_HHMMSS.zip` con: `datos.json` (todas las tablas con sus relaciones e identificadores, tomadas en una sola foto consistente), `manifiesto.json` (versión, fecha y hora, identificador único, cantidad por tabla, huella SHA-256 y firma), `configuracion.json` y `LEEME.txt`. No incluye contraseñas.
- **Verificación**: después de guardar, la app vuelve a leer el ZIP y comprueba la huella SHA-256 y las cantidades. Si algo no cuadra, borra ese archivo, conserva los anteriores y avisa.
- **Restaurar copia de seguridad**: desde un ZIP de cualquier carpeta o memoria USB, o una copia del servidor. Muestra fecha, tamaño, versión, integridad y compatibilidad. Antes de restaurar guarda el estado actual (carpeta y servidor). La restauración es **todo o nada** (una sola transacción): si algo falla, los datos quedan como estaban. Se rechazan archivos dañados o modificados (firma).
- **Historial** de todas las operaciones (manual, automático, al cerrar, nocturno, restauración; exitoso o fallido, con el motivo).

## Instalación (paso único)
1. En Supabase: **Integrations → Cron → Enable** (activa la tarea programada).
2. **SQL Editor** → pegar `supabase/10_respaldos.sql` → **Run** (después del 09). Si el Cron no estaba activo, actívalo y vuelve a pegar el archivo (no pasa nada por repetirlo).
3. En cada computadora de socio (Chrome o Edge): Administración → Respaldos → **Seleccionar carpeta** (por ejemplo Documentos o un disco externo).

## Pruebas en Netlify
- [ ] Respaldos → Estado: "Copia nocturna en el servidor: Activa".
- [ ] Seleccionar carpeta → crear "Respaldos GasBol" → **Realizar respaldo ahora** → ventana de progreso → "Respaldo realizado correctamente" con fecha, ubicación, nombre y tamaño; el ZIP está en la carpeta.
- [ ] Abrir el ZIP: tiene datos.json, manifiesto.json, configuracion.json y LEEME.txt.
- [ ] Al día siguiente, al abrir la app aparece la copia nocturna (…_S-xxxxxxxx.zip) y, si pasaron 24 h, uno automático.
- [ ] Registrar algo y cerrar la pestaña → aparece "¿Salir del sitio?" y empieza el respaldo; quedarse hasta que termine.
- [ ] Desconectar la memoria USB de la carpeta y hacer un respaldo → mensaje claro, queda en el historial como fallido, se puede intentar de nuevo.
- [ ] Restaurar: elegir un ZIP → ver fecha, tamaño, versión y "Archivo sano" → escribir RESTAURAR → la app se recarga con esos datos.
- [ ] Cambiar una letra dentro de datos.json de un ZIP y tratar de restaurarlo → la app lo rechaza.

Nota: en el celular o en navegadores sin carpeta (Firefox, Safari), "Realizar respaldo ahora" descarga el ZIP en Descargas; los automáticos funcionan en las computadoras con Chrome o Edge y la copia nocturna del servidor funciona siempre.

---

# Facturas al programa del gobierno (archivo 11)

## Qué incluye
- En **Programa del gobierno**, tres botones arriba:
  - **Precios de los servicios**: los socios van directo a Configuración → Precios del programa; el resto ve los precios vigentes (solo mirar).
  - **Facturas al gobierno**: lista de facturas entregadas (N° de factura, fecha, monto, órdenes que cubre, foto o PDF) con su estado: *Pendiente de pago*, *Pago parcial* o *Pagada*, y los días que lleva esperando.
  - **Pagos recibidos** (socios): los pagos del programa, ahora con la columna de facturas que pagaron.
- **Registrar factura**: N° de factura, fecha, monto (se llena solo con la suma de las órdenes marcadas; se puede cambiar) y las órdenes por cobrar que van en ella. Una orden no puede estar en dos facturas y no se repite el N° de factura.
- **Registrar pago** desde una factura (socios): abre el pago con sus órdenes ya marcadas. El dinero entra a la cuenta elegida como siempre y la factura pasa sola a "Pagada".
- Una factura con error se **anula con motivo** (no se borra); si el programa ya pagó alguna de sus órdenes, primero hay que anular ese pago.
- En "Por cobrar" cada orden muestra su factura o "Sin factura".

## Instalación (paso único)
1. **SQL Editor** → pegar `supabase/11_programa_facturas.sql` → **Run** (después del 10).
2. Volver a pegar `supabase/10_respaldos.sql` → **Run** (corrección: el respaldo ya no tiene límite de cantidad de tablas; sin esto, con la tabla nueva el respaldo daría error).

## Pruebas en Netlify
- [ ] Programa del gobierno → **Precios de los servicios**: un socio llega a Configuración → Precios del programa; la secretaria ve la lista de precios vigentes.
- [ ] **Facturas al gobierno** → **+ Registrar factura** → N° 1544, fecha, marcar dos órdenes → el monto se llena solo → Guardar → aparece "Pendiente de pago".
- [ ] Intentar registrar otra factura con el mismo N° → la app lo rechaza.
- [ ] En la factura → **Registrar pago** (socio) → cuenta del programa → Registrar → la factura queda "Pagada" y en Pagos recibidos se ve su N°.
- [ ] Anular una factura sin pagos → pide motivo; sigue a la vista como anulada y sus órdenes vuelven a "Sin factura".
- [ ] Administración → Respaldos → **Realizar respaldo ahora** sigue funcionando.

---

# Pago combinado (archivo 12)

## Qué incluye
- En una orden → **Registrar pago** → **+ Agregar otra forma de pago**: el cliente puede pagar una parte en efectivo, otra por QR y otra por depósito (hasta tres formas en el mismo cobro).
- La ventana muestra el saldo, el total del cobro y lo que queda debiendo; no deja pasar del saldo.
- Se guarda todo junto o nada. Cada parte queda como un cobro con su forma de pago, así la caja del día y las cuentas cuadran como siempre.
- **Un solo recibo** con las formas de pago y el monto de cada una. Se vuelve a imprimir desde "Pagos del cliente" → Recibo.
- El recibo agrupa los ítems en **Servicios realizados** y **Productos vendidos**.

## Instalación (paso único)
1. **SQL Editor** → pegar `supabase/12_pago_combinado.sql` → **Run** (después del 11). Se puede volver a ejecutar.
   (Cobrar con una sola forma de pago funciona aunque todavía no lo hayas pegado.)

## Pruebas en Netlify
- [ ] Orden con saldo Bs 100 → Registrar pago → Efectivo 60 → + Agregar otra forma de pago → QR 40 → el recibo de la derecha muestra las dos formas → Registrar e imprimir.
- [ ] En "Pagos del cliente" aparecen dos cobros (Efectivo y QR); el botón Recibo de cualquiera de los dos imprime el mismo recibo con el total de Bs 100.
- [ ] Caja y cierre: el efectivo suma 60 y el QR 40.
- [ ] Poner montos que pasen el saldo → la app avisa y no guarda nada.

---

# Factura de la orden con monto facturado (archivo 13)

## Qué incluye
- En cada orden, recuadro **Factura, crédito y devoluciones** → **Con factura** (N° y **monto facturado**, que se escribe a mano: no siempre es el total que pagó el cliente) o **Sin factura** (monto facturado Bs 0).
- **Sin este paso el trabajo no se puede marcar como "Terminado"** (ni la secretaria ni el técnico). Una venta de mostrador no se entrega sin este paso.
- Mientras falte, la orden muestra "Falta registrar la factura"; al pulsar "Marcar terminado" la app lleva al recuadro de la factura.
- El IVA y el IT se calculan sobre el monto facturado. Se puede corregir con **Cambiar** (queda en la auditoría).
- Las órdenes que ya estaban terminadas, cobradas o entregadas quedan registradas como estaban.

## Instalación (paso único)
1. **SQL Editor** → pegar `supabase/13_factura_orden.sql` → **Run** (después del 12). Se puede volver a ejecutar.

## Pruebas en Netlify
- [ ] Orden en trabajo → **Marcar terminado** → la app avisa y marca en rojo el recuadro de la factura.
- [ ] **Con factura** → N° 501, monto 1500 (aunque el total sea otro) → Guardar → "Monto facturado Bs 1.500,00".
- [ ] Ahora **Marcar terminado** funciona.
- [ ] En otra orden → **Sin factura** → "Monto facturado Bs 0,00" y se puede terminar.
- [ ] Como técnico, en un trabajo sin factura registrada, "Marcar terminado" muestra el aviso.

# Funcionamiento sin Internet (archivo 14)

## Qué hace
- La app **queda instalada en el equipo**: si se corta Internet, abre igual (también al recargar o al volver a abrir el navegador). En el celular se puede "Agregar a la pantalla de inicio".
- Lo que ya se vio con Internet (clientes, vehículos, productos, órdenes, listas…) queda **guardado cifrado** en el equipo y se puede consultar y buscar sin conexión.
- Lo que se registra sin Internet se guarda en una **cola cifrada** en el equipo y se envía **solo**, en orden y una por una, cuando vuelve la conexión.
- **Nunca se duplica**: cada operación lleva su propio identificador; si se corta en pleno envío, el servidor reconoce que ya la tenía.
- **Nunca se pisa en silencio**: si otra persona cambió el mismo dato mientras tanto, queda como **Conflicto** con los dos valores a la vista. Solo un **socio** puede decidir "Aplicar mi cambio igual"; los demás dejan el valor del servidor y avisan.
- **Pendiente no es confirmado**: lo hecho sin Internet se muestra como *"Guardado en este equipo, pendiente de sincronizar"* hasta que el servidor lo acepta. Una orden sin Internet no tiene número hasta entonces.
- **Sincronizar no es aprobar**: al llegar, el servidor vuelve a revisar permisos y reglas (saldo, factura, sucursal…). Lo que no cumple queda **Rechazado** con el motivo; no se aplica.
- Al **cerrar sesión** se borra del equipo la copia de lectura; lo pendiente **no se pierde** (se envía al volver a entrar ese usuario).
- Todo queda en el servidor (tabla `sync_operaciones`): quién, desde qué equipo, hora real en que se hizo, hora en que llegó y resultado.

## Indicador de conexión (abajo del menú; en el celular arriba)
| Color | Significa |
|---|---|
| 🟢 Verde | Conectado y sincronizado |
| 🟡 Amarillo | Sincronizando (muestra el avance, ej. 2/5) |
| 🔴 Rojo | Sin conexión (o el servidor no responde aunque haya Wi-Fi) |
| 🔵 Azul | Hay registros pendientes de enviar (número en azul) |
| ⚪ Gris | Todavía no se sabe |

Un número rojo con **!** indica operaciones que **necesitan revisión** (rechazadas, en conflicto o dudosas). Al tocar el indicador se abre el panel: pendientes, última sincronización, avance, errores, "Enviar ahora", historial y, para los socios, los problemas de **todos los equipos** con "Marcar revisada".

## Qué funciona sin Internet (clasificación A–B–C)
**A · Funciona completo sin Internet (se envía después):** consultar y buscar lo ya visto; registrar clientes, vehículos y cilindros; crear órdenes de trabajo y ventas de mostrador (con productos y adelanto); cambiar datos de clientes/vehículos; registrar gastos, compras, movimientos de caja e inventario que usan formularios normales; **pedir pagos de compras** (llegan como "Por aprobar": sincronizar nunca aprueba); metas y presupuestos; leer e imprimir los **manuales**.

**B · Funciona con límites:**
- Las acciones sobre una orden creada sin Internet (cobrar, imprimir recibo, factura, cambiar estado) esperan a que se confirme, porque necesitan su número.
- Si se corta la conexión **en pleno envío** de una acción especial (cobro combinado, cierre de caja, etc.) queda como **"Por revisar"**: antes de reenviarla hay que mirar que no se haya guardado ya.
- Las listas y reportes muestran lo último guardado en el equipo (pueden no estar al día).
- Las **aprobaciones** (compras, pagos, ajustes, cierres) hechas sin Internet se envían después y el servidor vuelve a revisar quién aprueba y el saldo; si otro socio ya decidió, quedan "Rechazadas" con el motivo en el panel.
- El "Background Sync" (enviar con la app cerrada) solo existe en algunos navegadores (Chrome/Android); en los demás se envía al abrir la app.

**C · Necesita Internet sí o sí:** entrar por primera vez en un equipo, contraseñas y usuarios, subir fotos/PDF/comprobantes (también el comprobante de un pedido de pago), respaldos y restauración, identidad (logos, colores), borrar registros, y ver datos que nunca se abrieron en ese equipo.

## Instalación (paso único)
1. **SQL Editor** → pegar `supabase/14_sin_internet.sql` → **Run** (después del 13). Se puede volver a ejecutar.
2. Volver a desplegar en Netlify (el archivo `sw.js` se genera solo al compilar).

## Pruebas en Netlify (con el celular o la PC)
1. Abre la app con Internet y recorre Inicio, Órdenes y busca un cliente → indicador **verde**.
2. Activa **modo avión** (o desconecta el Wi-Fi) → el indicador pasa a **rojo**.
3. Recarga la página → la app **abre igual**.
4. Busca el mismo cliente → aparece (copia del equipo).
5. Venta de mostrador → **+ Nuevo cliente** → guarda → agrega un producto → **Registrar venta** → aparece *"Guardada en este equipo, pendiente de sincronizar"* sin número; el indicador muestra el **número azul**.
6. En Órdenes aparece el aviso de órdenes pendientes.
7. **Cierra el navegador** por completo y vuelve a abrirlo sin Internet → lo pendiente sigue ahí.
8. Prueba algo de la lista C (cambiar contraseña o subir una foto) → mensaje claro de que necesita Internet.
9. Quita el modo avión → en segundos pasa a **amarillo** y luego **verde**; aparece *"ya fueron confirmadas por el servidor"*; la venta ya tiene número.
10. Revisa en Supabase (`sync_operaciones`) que el cliente y la venta están **una sola vez**, con la hora real y el equipo.
11. **Conflicto:** en dos equipos abre el mismo cliente. En el equipo A, sin Internet, cambia el WhatsApp. En el equipo B, con Internet, cambia el WhatsApp a otro número. Reconecta A → queda **Conflicto** con los dos valores; el dato de B no se pisó.
12. **Rechazo:** sin Internet, registra un cobro mayor al saldo de una orden ya confirmada → al reconectar queda **Rechazado** con el motivo.
13. **Permisos:** con un usuario técnico, sin Internet, intenta algo que su rol no puede → al reconectar queda rechazado por permiso.
14. **Corte en pleno envío:** registra 3 cosas sin Internet, reconecta y apaga el Wi-Fi a los 1–2 segundos → al volver, se completa sin duplicar.
15. **Servidor caído con Wi-Fi:** el indicador no debe decir "conectado".
16. Como socio, abre el panel → "Problemas de todos los equipos" → **Marcar revisada** con una nota.
17. Cierra sesión con algo pendiente → al volver a entrar ese usuario, se envía.
18. Revisa que en la base del navegador (F12 → Application → IndexedDB → gasbol-offline) **no se lean** nombres ni teléfonos (están cifrados).
19. Prueba en el celular "Agregar a la pantalla de inicio" y ábrela sin Internet.
20. Después de un nuevo despliegue, la app se actualiza sola al volver a abrirla.

# Crear usuarios sin correos de confirmación (archivo 17)

- Los usuarios se crean desde **Administración → Usuarios → Crear usuario**. La cuenta se crea directamente en la base (contraseña cifrada) y queda confirmada: la persona entra de inmediato. Ya **no hace falta** desactivar "Confirm email" en Supabase.
- Solo un socio puede crear usuarios. Queda en la auditoría quién lo creó.
- Si el archivo 17 todavía no se pegó, la app usa la forma anterior (necesita "Confirm email" desactivado).
- Crear usuarios, contraseñas y respaldos necesitan Internet; nunca pasan por la cola sin Internet, y si algo así llegara, sus datos no se guardan.

# Manuales (funciones, procedimientos y uso de la app)

- **Socio:** menú Administración → **Manuales**. Elige "Todos los roles" o un rol (Socio administrador, Secretaria, Técnico, Ayudante) y las partes: organigramas, manual de funciones, manual de procedimientos (P-01 a P-15) y manual de uso de la plataforma.
- **Los demás usuarios:** Mi cuenta → **Mi manual** (ven el de su rol y los procedimientos en que participan).
- **Imprimir o guardar PDF:** botón "Imprimir o guardar PDF" → en la ventana de impresión elegir la impresora o "Guardar como PDF". Cada parte empieza en hoja nueva (A4).
- El contenido está en `src/lib/manuales.ts` (texto sencillo, fácil de cambiar). No necesita SQL.

# Compras y pagos con aprobación (archivo 16)

## Cómo funciona
1. **La secretaria registra la compra** (Compras → Nueva compra). Queda **Por aprobar**.
2. **Un socio la aprueba** (pestaña "Por aprobar" → Aprobar) o la rechaza con motivo. Las compras desde el monto de Configuración (hoy Bs 3.000) siguen necesitando a los dos socios.
3. **La secretaria pide el pago** de una compra aprobada (botón **Pedir pago**): monto, de dónde se paga, factura/referencia, nota y foto del comprobante. **Todavía no sale el dinero.**
4. **Un socio aprueba el pago** (pestaña "Por aprobar" → **Aprobar pago**): elige la cuenta, la fecha y la referencia. Recién ahí se registra el pago y baja el saldo de la compra y de la cuenta. O lo **rechaza** con motivo.
5. Quien pidió el pago puede **retirarlo** (con motivo) mientras no esté aprobado. Nada se borra: todo queda en "Pagos pedidos" y en Auditoría.

Controles: no se puede pedir más de lo que falta pagar (descontando lo ya pedido); al aprobar se vuelve a revisar el saldo; la secretaria de otra sucursal no ve ni pide pagos de compras ajenas; un socio puede seguir pagando directamente. En Inicio, el socio ve "Compras y pagos por aprobar".

## Instalación (paso único)
1. **SQL Editor** → pegar `supabase/16_aprobacion_pagos.sql` → **Run** (después del 15). Se puede volver a ejecutar.
2. Volver a desplegar en Netlify.

El archivo da a las secretarias el permiso **Compras: editar** si no tenían ningún permiso de compras (si un socio ya les había puesto "ver" o "editar", se respeta).

## Pruebas en Netlify
1. Como **secretaria**: Compras → Nueva compra → guardar → aparece "Por aprobar".
2. Como **socio**: Inicio muestra "Compras y pagos por aprobar"; Compras → Aprobar.
3. Como **secretaria**: pestaña "Por recibir o pagar" → **Pedir pago** → aparece "Pago pedido… todavía no salió el dinero". El saldo de la compra no cambia.
4. Como **socio**: "Por aprobar" → **Aprobar pago** → elegir cuenta → el saldo de la compra baja y el pago aparece en la cuenta.
5. Pide otro pago y recházalo como socio con un motivo: queda "Rechazado" con el motivo en "Pagos pedidos".

# Correcciones de la auditoría (archivo 15)

## Qué corrige
- **Seguridad:** algunas funciones del técnico (ver orden, agregar repuesto, cambiar estado, observación) y del conteo de inventario dejaban pasar a alguien **sin sesión**, o a cualquier usuario en órdenes sin técnico asignado. Ya no.
- **Sin sesión no se ejecuta nada** en la base (solo "olvidé mi contraseña"). Las funciones internas (stock, saldos de cuentas, adelantos de sueldo, gastos fijos) ya no se pueden llamar desde fuera: solo las usa la propia base.
- **Cobros al mismo tiempo:** dos cobros simultáneos a la misma orden podían pasar el saldo y dejar mal el "pagado". Ahora se atienden uno por uno (igual pagos de compras/gastos fijos y movimientos de caja).
- **Datos:** precio negativo en productos de la orden y textos gigantes ya no entran.

## Instalación (paso único)
1. **SQL Editor** → pegar `supabase/15_auditoria.sql` → **Run** (después del 14). Se puede volver a ejecutar.
2. Si en el futuro se pega un archivo SQL nuevo, volver a ejecutar el 15 al final.
3. Volver a desplegar en Netlify (incluye cabeceras de seguridad nuevas en `netlify.toml`).

## Pruebas en Netlify
1. Entra como **técnico**: el menú ya no muestra "Nueva orden de trabajo" y `/ordenes/nueva` dice "Sin permiso".
2. Como técnico, abre un trabajo asignado: se ve y se pueden cargar repuestos (sigue funcionando).
3. Como secretaria: cobra, imprime recibo, cierra caja, descarga PDF y Excel → todo igual que antes.
4. Como socio: Respaldos → "Realizar respaldo ahora" → se descarga el ZIP.

## Orden de instalación completo (base nueva)
`01_instalacion_fase1.sql` → `02_fase2.sql` → `03_fase3.sql` → `04_fase4.sql` → `05_fase5.sql` → `06_fase6.sql` → `07_finanzas.sql` → `08_identidad.sql` → `09_usuarios_claves.sql` → `10_respaldos.sql` → `11_programa_facturas.sql` → `12_pago_combinado.sql` → `13_factura_orden.sql` → `14_sin_internet.sql` → `15_auditoria.sql` → `16_aprobacion_pagos.sql` → `17_crear_usuarios.sql`
(Si alguna vez se vuelve a ejecutar un archivo anterior, no se pierde nada de las finanzas.)
