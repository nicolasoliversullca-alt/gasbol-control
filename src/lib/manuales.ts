/** Manuales de GasBol S.R.L.: funciones, procedimientos y uso de la plataforma por rol.
 *  El contenido está escrito para la forma en que trabaja la app (roles y permisos reales). */

export type RolManual = 'socio' | 'secretaria' | 'tecnico' | 'ayudante'
export const ROLES_MANUAL: RolManual[] = ['socio', 'secretaria', 'tecnico', 'ayudante']

export interface Funcion {
  rol: RolManual
  cargo: string
  equivale: string
  depende: string
  supervisa: string
  objetivo: string
  funciones: string[]
  responsabilidades: string[]
  autoriza: string[]
  noPuede: string[]
  indicadores: string[]
  perfil: string[]
  reparto?: string[]
}

export const FUNCIONES: Funcion[] = [
  {
    rol: 'socio',
    cargo: 'Socio administrador',
    equivale: 'Administrador, contador y supervisor',
    depende: 'Junta de socios (decisiones grandes se toman entre los dos socios)',
    supervisa: 'Secretarias, técnicos y ayudantes de las dos sucursales',
    objetivo: 'Dirigir GasBol para que cada sucursal cubra sus gastos y deje ganancia: aprobar el dinero que sale, controlar caja, inventario y resultados, y cuidar a clientes y personal.',
    reparto: [
      'Socio de la parte técnica: calidad de los trabajos, técnicos y ayudantes, personal (recursos humanos) y sucursal principal (Av. Mutualista).',
      'Socio de contabilidad: dinero, impuestos, compras, reportes, marketing y sucursal Satélite Norte.',
      'Los dos son administradores en la app y se reemplazan cuando uno no está.',
    ],
    funciones: [
      'Aprobar o rechazar las compras que registran las secretarias (desde el monto fijado en Configuración, hoy {LIMITE}, aprueban los dos socios).',
      'Aprobar o rechazar los pagos a proveedores que piden las secretarias; elegir la cuenta de la que sale el dinero.',
      'Firmar el cierre de caja diario de cada sucursal después de la secretaria y revisar las diferencias.',
      'Aprobar los ajustes de inventario y hacer el conteo mensual de la sucursal que le toca.',
      'Autorizar ventas a crédito y revisar las cuentas por cobrar y por pagar.',
      'Registrar y pagar gastos fijos, adelantos y sueldos; firmar la planilla de fin de mes.',
      'Fijar metas mensuales por sucursal y revisarlas en la reunión de socios.',
      'Controlar el programa del gobierno: precios vigentes, facturas entregadas y pagos recibidos.',
      'Crear y desactivar usuarios, dar permisos y atender los pedidos de "olvidé mi contraseña".',
      'Mantener la configuración: precios, parámetros, cuentas bancarias, identidad de la empresa.',
      'Revisar los respaldos y la auditoría de la app.',
    ],
    responsabilidades: [
      'Que todo el dinero que sale tenga aprobación y comprobante.',
      'Que la caja de cada día cuadre o que la diferencia esté explicada.',
      'Que el inventario del sistema coincida con el físico (conteo mensual).',
      'Que el flujo de caja de las próximas 4 semanas no baje del fondo mínimo.',
      'Que las secretarias tengan los permisos justos para su trabajo.',
    ],
    autoriza: ['Compras', 'Pagos a proveedores', 'Ajustes de inventario', 'Ventas a crédito', 'Cierres de caja', 'Sueldos y adelantos', 'Usuarios y permisos'],
    noPuede: ['Borrar registros: todo se anula con motivo y queda en la auditoría.', 'Quitarse el rol de socio al administrador principal.'],
    indicadores: ['Resultado del mes por sucursal (ventas − costos − gastos fijos)', 'Días que cubren el punto de equilibrio', 'Días de espera del pago del programa', 'Diferencias de caja y faltantes de inventario', 'Avance de metas'],
    perfil: ['Conoce el negocio GNV y las reglas del programa del gobierno.', 'Maneja finanzas básicas, impuestos (IVA 13 % e IT 3 %) y control interno.'],
  },
  {
    rol: 'secretaria',
    cargo: 'Secretaria de sucursal',
    equivale: 'Vendedora de caja y promotora',
    depende: 'Socio responsable de la sucursal',
    supervisa: 'Coordina a técnicos y ayudantes de su sucursal cuando no están los socios (sin mando sobre sus sueldos ni permisos)',
    objetivo: 'Atender a los clientes de la sucursal de principio a fin: registrar, cobrar, facturar, entregar y avisar, con la caja del día cuadrada.',
    funciones: [
      'Recibir al cliente, registrar o actualizar cliente, vehículo y cilindros.',
      'Abrir la orden de trabajo (cliente particular o programa del gobierno) o registrar la venta de mostrador.',
      'Asignar el técnico y el ayudante a cada orden.',
      'Cobrar adelantos y saldos (efectivo, QR, transferencia; hasta 3 formas en un cobro) e imprimir el recibo.',
      'Registrar si la orden lleva factura (N° y monto facturado) o no, antes de terminar o entregar.',
      'Entregar el vehículo cuando el trabajo está terminado y cobrado.',
      'Preparar el envío al programa del gobierno con sus documentos y registrar las observaciones.',
      'Registrar pagos y gastos de caja chica con la foto del comprobante.',
      'Hacer el cierre de caja del día: contar el efectivo y firmar.',
      'Enviar avisos de mantenimiento y recalificación por WhatsApp y anotar el resultado.',
      'Registrar compras de la sucursal y pedir su pago (un socio aprueba).',
      'Enviar y recibir traspasos de inventario y pedir ajustes cuando el stock no cuadra.',
    ],
    responsabilidades: [
      'Que cada cobro tenga su recibo y esté en la caja del día.',
      'Que ninguna orden se termine o entregue sin el paso de factura.',
      'Que los datos de clientes y vehículos estén completos (WhatsApp, placa, cilindros).',
      'Que el cierre de caja se haga todos los días a la hora fijada (hoy {HORA}).',
    ],
    autoriza: ['Ninguna aprobación de dinero: pide y un socio aprueba.'],
    noPuede: ['Aprobar compras, pagos a proveedores ni ajustes de inventario.', 'Ver datos de la otra sucursal.', 'Cambiar precios del programa, usuarios ni configuración.', 'Registrar movimientos después de firmar el cierre del día.'],
    indicadores: ['Diferencia de caja del día (meta: Bs 0)', 'Órdenes terminadas sin cobrar', 'Avisos enviados y clientes que volvieron', 'Órdenes del programa enviadas a tiempo'],
    perfil: ['Atención al cliente y manejo de dinero.', 'Uso de celular o computadora y WhatsApp.'],
  },
  {
    rol: 'tecnico',
    cargo: 'Técnico',
    equivale: 'Técnico de taller',
    depende: 'Socio de la parte técnica; en el día a día coordina con la secretaria de la sucursal',
    supervisa: 'Al ayudante asignado a sus órdenes',
    objetivo: 'Hacer bien y a tiempo las conversiones, mantenimientos y recalificaciones asignadas, anotando lo que se usa.',
    funciones: [
      'Revisar en "Mis trabajos" las órdenes que tiene asignadas.',
      'Pulsar "Empezar trabajo" al empezar y "Marcar terminado" al acabar.',
      'Anotar cada repuesto usado del inventario de la sucursal (y su número de serie si lo lleva).',
      'Escribir observaciones técnicas (lo que encontró, lo que recomienda al cliente).',
      'Avisar a la secretaria si falta un repuesto o si el cliente debe autorizar algo más.',
      'Cuidar las herramientas y el orden del taller.',
    ],
    responsabilidades: [
      'Calidad y seguridad del trabajo con GNV.',
      'Que todo repuesto usado quede anotado en la orden (si no, el inventario no cuadra).',
    ],
    autoriza: ['Nada de dinero.'],
    noPuede: ['Abrir órdenes nuevas ni ventas.', 'Cobrar, ver la caja ni precios de compra.', 'Ver órdenes de otros técnicos.', 'Terminar una orden sin el paso de factura (lo registra la secretaria).'],
    indicadores: ['Trabajos terminados por día', 'Trabajos devueltos por reclamo', 'Repuestos sin anotar detectados en el conteo'],
    perfil: ['Conocimiento de sistemas GNV (kits de 3.ª, 4.ª y 5.ª generación) y cilindros.', 'Normas de seguridad de gas vehicular.'],
  },
  {
    rol: 'ayudante',
    cargo: 'Ayudante de taller',
    equivale: 'Auxiliar técnico',
    depende: 'Técnico de la orden y socio de la parte técnica',
    supervisa: 'A nadie',
    objetivo: 'Apoyar al técnico en los trabajos asignados y anotar lo que se usa.',
    funciones: [
      'Ver las órdenes en las que está como ayudante.',
      'Anotar repuestos usados y observaciones cuando el técnico se lo pide.',
      'Preparar el vehículo y el área de trabajo; limpieza y orden.',
    ],
    responsabilidades: ['Seguir las instrucciones del técnico y las normas de seguridad.'],
    autoriza: ['Nada.'],
    noPuede: ['Cambiar el estado de la orden (lo hace el técnico).', 'Abrir órdenes, cobrar ni ver la caja.'],
    indicadores: ['Trabajos apoyados por día', 'Orden y limpieza del taller'],
    perfil: ['Interés en mecánica y GNV; responsable y puntual.'],
  },
]

export interface Paso { quien: RolManual | 'cliente' | 'sistema'; que: string }
export interface Procedimiento {
  codigo: string
  nombre: string
  objetivo: string
  cuando: string
  roles: RolManual[]
  pasos: Paso[]
  controles: string[]
  pantalla: string
}

export const PROCEDIMIENTOS: Procedimiento[] = [
  {
    codigo: 'P-01', nombre: 'Recepción del vehículo y orden de trabajo',
    objetivo: 'Registrar al cliente y el trabajo a hacer antes de tocar el vehículo.',
    cuando: 'Cada vez que llega un vehículo al taller.',
    roles: ['secretaria'], pantalla: 'Nueva orden de trabajo',
    pasos: [
      { quien: 'secretaria', que: 'Elige el tipo: Cliente particular o Programa del gobierno.' },
      { quien: 'secretaria', que: 'Busca la placa. Si no existe, registra cliente (nombre, WhatsApp, cómo nos conoció, tipo) y vehículo con sus cilindros.' },
      { quien: 'secretaria', que: 'Elige los servicios (en el programa salen con el precio fijo vigente) y los productos que el cliente paga aparte.' },
      { quien: 'secretaria', que: 'Asigna el técnico y, si hace falta, el ayudante. Anota las observaciones del cliente.' },
      { quien: 'secretaria', que: 'Si el cliente deja adelanto, lo cobra y entrega el recibo (P-04).' },
      { quien: 'secretaria', que: 'Pulsa "Guardar orden de trabajo". La orden queda "Recibido".' },
      { quien: 'sistema', que: 'La orden aparece en "Mis trabajos" del técnico.' },
    ],
    controles: ['No se trabaja ningún vehículo sin orden.', 'Para el programa, el vehículo debe tener sus cilindros registrados.'],
  },
  {
    codigo: 'P-02', nombre: 'Venta de mostrador',
    objetivo: 'Vender productos sin trabajo de taller.',
    cuando: 'Cuando un cliente compra solo productos.',
    roles: ['secretaria'], pantalla: 'Nueva orden de trabajo → Venta de mostrador',
    pasos: [
      { quien: 'secretaria', que: 'Busca o registra al cliente; si no quiere dejar datos, escribe solo un nombre.' },
      { quien: 'secretaria', que: 'Agrega los productos y cantidades.' },
      { quien: 'secretaria', que: 'Registra la venta, cobra (P-04) y registra la factura o "sin factura" (P-05).' },
      { quien: 'secretaria', que: 'Entrega el producto y marca la venta como entregada.' },
    ],
    controles: ['El stock baja solo al registrar la venta.', 'No se entrega sin el paso de factura.'],
  },
  {
    codigo: 'P-03', nombre: 'Trabajo en el taller',
    objetivo: 'Hacer el trabajo y dejar anotado lo que se usó.',
    cuando: 'Desde que el técnico toma la orden hasta que la termina.',
    roles: ['tecnico', 'ayudante', 'secretaria'], pantalla: 'Mis trabajos',
    pasos: [
      { quien: 'tecnico', que: 'Abre la orden en "Mis trabajos" y pulsa "Empezar trabajo".' },
      { quien: 'tecnico', que: 'Anota cada repuesto usado (con número de serie si lo lleva).' },
      { quien: 'ayudante', que: 'Apoya y anota repuestos u observaciones si el técnico se lo pide.' },
      { quien: 'tecnico', que: 'Escribe la observación técnica final.' },
      { quien: 'secretaria', que: 'Registra el paso de factura (P-05) si todavía no está.' },
      { quien: 'tecnico', que: 'Pulsa "Marcar terminado". Si la app dice que falta la factura, avisa a la secretaria.' },
    ],
    controles: ['Un repuesto se quita solo mientras la orden no está terminada.', 'El técnico ve solo sus órdenes.'],
  },
  {
    codigo: 'P-04', nombre: 'Cobro y recibo',
    objetivo: 'Cobrar lo que corresponde y dejarlo en la caja del día con su recibo.',
    cuando: 'Al recibir un adelanto, un pago a cuenta o el saldo.',
    roles: ['secretaria'], pantalla: 'Órdenes de trabajo → orden → Cobrar',
    pasos: [
      { quien: 'secretaria', que: 'Abre la orden y pulsa "Cobrar". La app muestra el saldo.' },
      { quien: 'secretaria', que: 'Elige la forma de pago; puede combinar hasta tres (por ejemplo efectivo y QR).' },
      { quien: 'secretaria', que: 'Revisa la vista previa del recibo y guarda.' },
      { quien: 'secretaria', que: 'Imprime el recibo (o lo guarda en PDF) y lo entrega al cliente.' },
      { quien: 'sistema', que: 'El cobro entra a la caja o a la cuenta QR del día; el saldo de la orden baja.' },
    ],
    controles: ['No se puede cobrar más que el saldo.', 'Dos cobros a la vez a la misma orden se atienden uno por uno.', 'El recibo se puede reimprimir desde "Pagos del cliente".'],
  },
  {
    codigo: 'P-05', nombre: 'Factura de la orden',
    objetivo: 'Dejar claro si la orden se facturó y por cuánto (para impuestos).',
    cuando: 'Antes de terminar un trabajo o entregar una venta.',
    roles: ['secretaria'], pantalla: 'Orden → tarjeta "Factura"',
    pasos: [
      { quien: 'secretaria', que: 'Elige "Con factura" y escribe el N° y el monto facturado, o elige "Sin factura".' },
      { quien: 'sistema', que: 'IVA e IT se calculan sobre el monto facturado; sin factura el monto es Bs 0.' },
    ],
    controles: ['Sin este paso la orden no se puede marcar terminada ni entregada.', 'El técnico no puede registrar la factura.'],
  },
  {
    codigo: 'P-06', nombre: 'Entrega del vehículo',
    objetivo: 'Entregar solo lo que está terminado, facturado y cobrado (o a crédito autorizado).',
    cuando: 'Cuando el cliente recoge su vehículo.',
    roles: ['secretaria', 'socio'], pantalla: 'Órdenes de trabajo → orden',
    pasos: [
      { quien: 'secretaria', que: 'Verifica que la orden esté "Terminado" y sin saldo.' },
      { quien: 'socio', que: 'Si el cliente pide pagar después, autoriza la venta a crédito (en la orden: "Autorizar crédito").' },
      { quien: 'secretaria', que: 'Marca la orden como entregada y explica al cliente su próximo mantenimiento.' },
    ],
    controles: ['Una orden del programa pasa a "cobrada" solo cuando se registra el pago del programa (P-07).'],
  },
  {
    codigo: 'P-07', nombre: 'Programa del gobierno',
    objetivo: 'Cobrar al programa todo lo trabajado, sin perder documentos ni plazos.',
    cuando: 'Después de terminar cada orden del programa.',
    roles: ['secretaria', 'socio'], pantalla: 'Programa del gobierno',
    pasos: [
      { quien: 'secretaria', que: 'Marca las órdenes terminadas como enviadas y sube las fotos o PDF de lo enviado.' },
      { quien: 'secretaria', que: 'Si el programa observa algo, lo registra y lo corrige.' },
      { quien: 'secretaria', que: 'Registra las facturas entregadas al programa (N°, fecha, monto y órdenes que cubre); también puede hacerlo un socio.' },
      { quien: 'socio', que: 'Cuando llega el pago, lo registra marcando las órdenes que paga (una transferencia puede pagar varias).' },
      { quien: 'sistema', que: 'Las órdenes pasan a "cobradas" y la factura a "Pagada". En rojo lo que espera más de 30 días.' },
    ],
    controles: ['Los precios del programa salen solo de Configuración → Precios del programa.', 'Si el programa paga menos, se registra el monto real y la diferencia queda a la vista.'],
  },
  {
    codigo: 'P-08', nombre: 'Caja chica y pagos desde la sucursal',
    objetivo: 'Que todo gasto de la sucursal tenga comprobante.',
    cuando: 'Cada vez que sale dinero de la caja o de la cuenta QR de la sucursal.',
    roles: ['secretaria'], pantalla: 'Caja y cierre',
    pasos: [
      { quien: 'secretaria', que: 'Registra el pago o gasto chico con su concepto y la foto del comprobante.' },
      { quien: 'secretaria', que: 'Los depósitos de efectivo al banco se registran como salida de la caja del día.' },
    ],
    controles: ['Sin comprobante no hay gasto.', 'Nada se borra: un error se anula con motivo.'],
  },
  {
    codigo: 'P-09', nombre: 'Cierre de caja diario',
    objetivo: 'Comprobar que el dinero contado es igual al que dice la app.',
    cuando: 'Todos los días a la hora de cierre (hoy {HORA}).',
    roles: ['secretaria', 'socio'], pantalla: 'Caja y cierre → Cierre',
    pasos: [
      { quien: 'secretaria', que: 'Cuenta el efectivo y lo escribe; la app muestra lo esperado y la diferencia.' },
      { quien: 'secretaria', que: 'Si hay diferencia, escribe la explicación y firma el cierre.' },
      { quien: 'sistema', que: 'Después de firmar no se puede registrar ningún movimiento ese día en la sucursal.' },
      { quien: 'socio', que: 'Revisa y firma el cierre. Si no cuadra, puede pedir que se vuelva a contar.' },
    ],
    controles: ['Las diferencias aparecen en Alertas y en el reporte de la reunión.', 'El cierre se descarga en PDF.'],
  },
  {
    codigo: 'P-10', nombre: 'Compras y pagos a proveedores',
    objetivo: 'Que ninguna compra ni pago salga sin aprobación de un socio.',
    cuando: 'Cada vez que se compra mercadería o se paga un gasto a un proveedor.',
    roles: ['secretaria', 'socio'], pantalla: 'Compras',
    pasos: [
      { quien: 'secretaria', que: 'Registra la compra: proveedor, inventario o gasto, factura y comprobante. Queda "Por aprobar".' },
      { quien: 'socio', que: 'Aprueba o rechaza con motivo. Desde el monto de Configuración (hoy {LIMITE}) aprueban los dos socios.' },
      { quien: 'secretaria', que: 'Cuando llega la mercadería, pulsa "Recibir": entra al stock con su costo.' },
      { quien: 'secretaria', que: 'Pide el pago con "Pedir pago": monto, de dónde sale, factura y nota. Todavía no sale dinero.' },
      { quien: 'socio', que: 'Aprueba el pago eligiendo la cuenta y la fecha, o lo rechaza con motivo. Recién ahí se registra el pago.' },
    ],
    controles: ['No se pide más de lo que falta pagar.', 'Al anular una compra, sus pagos pedidos se cierran solos.', 'Un socio también puede pagar directamente.'],
  },
  {
    codigo: 'P-11', nombre: 'Inventario: traspasos, ajustes y conteo mensual',
    objetivo: 'Que el stock de la app sea el stock real.',
    cuando: 'Traspasos y ajustes cuando hacen falta; conteo una vez al mes por sucursal.',
    roles: ['secretaria', 'socio'], pantalla: 'Inventario',
    pasos: [
      { quien: 'secretaria', que: 'Traspaso: la sucursal de origen envía (sale de su stock) y la de destino pulsa "Recibir" (entra al suyo).' },
      { quien: 'secretaria', que: 'Ajuste: si algo no cuadra, pide un ajuste con el motivo.' },
      { quien: 'socio', que: 'Aprueba o rechaza el ajuste.' },
      { quien: 'socio', que: 'Conteo mensual: el socio responsable cuenta su sucursal, explica faltantes o sobrantes y cierra el conteo.' },
    ],
    controles: ['La cantidad no se cambia a mano.', 'Los productos con número de serie se siguen desde que entran hasta que salen en una orden.'],
  },
  {
    codigo: 'P-12', nombre: 'Seguimiento a clientes',
    objetivo: 'Que los clientes vuelvan a su mantenimiento y recalificación.',
    cuando: 'Cada día, revisando "Por avisar".',
    roles: ['secretaria'], pantalla: 'Por avisar',
    pasos: [
      { quien: 'secretaria', que: 'Revisa los vehículos con mantenimiento o recalificación por vencer o vencidos.' },
      { quien: 'secretaria', que: 'Pulsa WhatsApp: el mensaje sale ya escrito con la plantilla.' },
      { quien: 'secretaria', que: 'Anota el resultado (agendó, no contesta, ya lo hizo en otro lado…).' },
    ],
    controles: ['Los avisos y sus resultados se ven en el reporte de la reunión de socios.'],
  },
  {
    codigo: 'P-13', nombre: 'Personal: adelantos y sueldos',
    objetivo: 'Pagar sueldos correctos y con firma.',
    cuando: 'Adelantos durante el mes; liquidación a fin de mes.',
    roles: ['socio'], pantalla: 'Personal',
    pasos: [
      { quien: 'socio', que: 'Registra cada adelanto (si es en efectivo o QR también queda en la caja del día, con recibo firmado).' },
      { quien: 'socio', que: 'A fin de mes: sueldo + bonos − descuentos − adelantos = líquido a pagar.' },
      { quien: 'socio', que: 'Registra el pago de cada persona y descarga la planilla PDF para la firma "recibí conforme".' },
      { quien: 'socio', que: 'Marca el gasto fijo "Personal · Sueldos" como pagado.' },
    ],
    controles: ['Los adelantos se descuentan solos.'],
  },
  {
    codigo: 'P-14', nombre: 'Trabajo sin Internet',
    objetivo: 'Seguir atendiendo aunque se corte Internet, sin perder ni duplicar nada.',
    cuando: 'Cuando el indicador de conexión está en rojo.',
    roles: ['secretaria', 'socio', 'tecnico', 'ayudante'], pantalla: 'Indicador de conexión (abajo del menú)',
    pasos: [
      { quien: 'secretaria', que: 'Sigue registrando: lo nuevo dice "Guardado en este equipo, pendiente de sincronizar".' },
      { quien: 'sistema', que: 'Al volver Internet se envía solo, en orden, sin duplicar; el indicador pasa a verde.' },
      { quien: 'socio', que: 'Revisa en el panel los rechazados o en conflicto y decide qué hacer.' },
    ],
    controles: ['Pendiente no es confirmado: una orden hecha sin Internet no tiene número hasta sincronizar.', 'Contraseñas, fotos y respaldos necesitan Internet.'],
  },
  {
    codigo: 'P-15', nombre: 'Usuarios, respaldos y auditoría',
    objetivo: 'Que cada persona entre con su usuario y que los datos estén a salvo.',
    cuando: 'Al entrar o salir alguien del equipo; respaldos todos los días.',
    roles: ['socio'], pantalla: 'Administración',
    pasos: [
      { quien: 'socio', que: 'Crea el usuario con su correo, rol y sucursal; la contraseña la genera el sistema.' },
      { quien: 'socio', que: 'Cuando alguien deja la empresa, desactiva su usuario (no se borra: queda su historial).' },
      { quien: 'socio', que: 'Atiende los pedidos de "Olvidé mi contraseña"; descarta los que no reconoce.' },
      { quien: 'socio', que: 'Revisa que el respaldo automático esté al día y descarga uno manual antes de cambios grandes.' },
      { quien: 'socio', que: 'Revisa la auditoría: quién cambió qué y cuándo.' },
    ],
    controles: ['Al administrador principal no se le puede quitar el rol de socio.'],
  },
]

export interface Tarea { titulo: string; pasos: string[] }
export const PLATAFORMA: Record<RolManual, { intro: string; tareas: Tarea[] }> = {
  socio: {
    intro: 'Ves las dos sucursales (o una, con el selector de sucursal). En Inicio tienes lo que espera tu aprobación.',
    tareas: [
      { titulo: 'Aprobar compras y pagos', pasos: ['Inicio → "Compras y pagos por aprobar" (o menú Compras).', 'Pestaña "Por aprobar": arriba los pagos pedidos, abajo las compras.', 'Compra: "Aprobar" o "Rechazar" con motivo.', 'Pago: "Aprobar pago" → elige la cuenta y la fecha → confirmar. O "Rechazar" con motivo.'] },
      { titulo: 'Firmar el cierre de caja', pasos: ['Menú Caja y cierre → pestaña Cierre.', 'Revisa lo esperado, lo contado y la explicación de la secretaria.', 'Pulsa "Firmar cierre". Descarga el PDF si lo necesitas.'] },
      { titulo: 'Aprobar ajustes y hacer el conteo', pasos: ['Menú Inventario → ajustes por aprobar → Aprobar o Rechazar.', 'Pestaña Conteo → abre el conteo de tu sucursal → escribe lo contado → explica diferencias → Cerrar conteo.'] },
      { titulo: 'Autorizar una venta a crédito', pasos: ['Menú Órdenes de trabajo → abre la orden.', 'Pulsa "Autorizar crédito" y pon la fecha de vencimiento.', 'Las cuentas por cobrar se siguen en Finanzas.'] },
      { titulo: 'Gastos fijos, flujo y resultados', pasos: ['Gastos fijos: marca cada gasto del mes como pagado.', 'Flujo de caja: revisa las próximas 4 semanas contra el fondo mínimo.', 'Rentabilidad y reportes: estado de resultados y comparación de periodos (PDF y Excel).'] },
      { titulo: 'Personal y planilla', pasos: ['Menú Personal → registrar adelantos.', 'Fin de mes: bonos y descuentos → guardar → registrar el pago de cada uno → descargar la planilla PDF.'] },
      { titulo: 'Metas y reunión de socios', pasos: ['Menú Metas: fija las metas del mes por sucursal.', 'Menú Reportes: resumen para la reunión mensual.'] },
      { titulo: 'Usuarios y permisos', pasos: ['Administración → Usuarios → "Crear usuario": correo, nombre, rol y sucursal.', 'Permisos: ninguno, ver o editar por módulo.', 'Pedidos de contraseña: "Restablecer" y entregar la nueva contraseña en persona.'] },
      { titulo: 'Configuración, identidad y respaldos', pasos: ['Configuración: precios, precios del programa, parámetros, cuentas bancarias y listas.', 'Identidad: datos de la empresa, logos y colores.', 'Respaldos: "Realizar respaldo ahora", historial y restaurar.'] },
      { titulo: 'Manuales', pasos: ['Administración → Manuales.', 'Elige el rol o "Todos" y las partes a incluir.', '"Imprimir o guardar PDF" → en la ventana de impresión elige "Guardar como PDF".'] },
    ],
  },
  secretaria: {
    intro: 'Ves solo tu sucursal. El menú muestra los módulos que el socio te habilitó.',
    tareas: [
      { titulo: 'Entrar a la app', pasos: ['Escribe tu correo y contraseña.', 'La primera vez la app te pide cambiar la contraseña.', 'Si la olvidaste: "Olvidé mi contraseña" y avisa a un socio.'] },
      { titulo: 'Registrar una orden de trabajo', pasos: ['Menú "Nueva orden de trabajo".', 'Elige "Cliente particular" o "Programa del gobierno".', 'Busca la placa o registra cliente y vehículo.', 'Elige servicios y productos, técnico y ayudante.', 'Cobra el adelanto si hay.', 'Botón verde "Guardar orden de trabajo".'] },
      { titulo: 'Registrar una venta de mostrador', pasos: ['Menú "Nueva orden de trabajo" → "Venta de mostrador".', 'Cliente (o solo un nombre) → productos → Registrar venta.', 'Cobra y registra la factura desde la misma venta.'] },
      { titulo: 'Cobrar e imprimir el recibo', pasos: ['Órdenes de trabajo → abre la orden → "Cobrar".', 'Monto y forma de pago (hasta tres formas).', 'Revisa la vista previa → Guardar → Imprimir.', 'Reimprimir: "Pagos del cliente" → recibo.'] },
      { titulo: 'Registrar la factura', pasos: ['En la orden, tarjeta "Factura".', '"Con factura": N° y monto facturado. O "Sin factura".', 'Sin este paso no se puede terminar ni entregar.'] },
      { titulo: 'Programa del gobierno', pasos: ['Menú Programa del gobierno.', 'Marca las órdenes como enviadas ("Marcar como enviadas") y sube los documentos.', 'Registra las observaciones del programa.', 'Registra las facturas entregadas al programa. Los pagos del programa los registra un socio.'] },
      { titulo: 'Avisos por WhatsApp', pasos: ['Menú Por avisar.', 'Botón WhatsApp → envía el mensaje.', '"Anotar resultado" con lo que respondió el cliente.'] },
      { titulo: 'Caja chica y cierre del día', pasos: ['Menú Caja y cierre → registrar pagos o gastos con foto del comprobante.', 'A la hora de cierre: pestaña Cierre → cuenta el efectivo → explica diferencias → Firmar.', 'Después de firmar no se registran más movimientos hoy.'] },
      { titulo: 'Compras y pedido de pago', pasos: ['Menú Compras → "Nueva compra" → guardar (queda Por aprobar).', 'Cuando llega la mercadería: "Recibir".', 'Pestaña "Por recibir o pagar" → "Pedir pago" → monto, de dónde sale, factura, nota → enviar.', 'Mira el estado en "Pagos pedidos". Puedes retirar el pedido mientras no esté aprobado.'] },
      { titulo: 'Inventario', pasos: ['Menú Inventario → Stock.', 'Traspaso: "Enviar" a la otra sucursal; la otra pulsa "Recibir".', 'Si algo no cuadra: botón "Ajuste" del producto → el socio lo aprueba.'] },
      { titulo: 'Si se corta Internet', pasos: ['Sigue trabajando: el indicador se pone rojo.', 'Lo nuevo queda "pendiente de sincronizar" y se envía solo al volver.', 'No cierres sesión mientras tengas pendientes.'] },
    ],
  },
  tecnico: {
    intro: 'Tu pantalla de inicio es "Mis trabajos": solo ves las órdenes asignadas a ti.',
    tareas: [
      { titulo: 'Empezar un trabajo', pasos: ['Abre "Mis trabajos" y toca la orden.', 'Pulsa "Empezar trabajo".'] },
      { titulo: 'Anotar repuestos', pasos: ['En la orden, en "Agregar repuesto o producto", escribe el nombre o el código.', 'Elige el producto, escribe la cantidad (y el número de serie si lleva) y pulsa "Agregar".', 'Si te equivocas, quita el repuesto mientras la orden no esté terminada.'] },
      { titulo: 'Observaciones y terminar', pasos: ['Escribe la observación técnica y pulsa "Guardar observación".', 'Pulsa "Marcar terminado".', 'Si la app dice que falta la factura, avisa a la secretaria y vuelve a pulsar cuando la registre.'] },
      { titulo: 'Sin Internet', pasos: ['Puedes seguir anotando; se envía solo al volver la conexión.'] },
    ],
  },
  ayudante: {
    intro: 'Ves las órdenes en las que estás como ayudante.',
    tareas: [
      { titulo: 'Ver tus trabajos', pasos: ['Abre "Mis trabajos" y toca la orden.'] },
      { titulo: 'Anotar repuestos u observaciones', pasos: ['Cuando el técnico te lo pida, agrega el repuesto o la observación en la orden.', 'El estado de la orden lo cambia el técnico.'] },
    ],
  },
}

export const NOMBRE_ROL: Record<RolManual, string> = { socio: 'Socio administrador', secretaria: 'Secretaria de sucursal', tecnico: 'Técnico', ayudante: 'Ayudante de taller' }
export const NOMBRE_QUIEN: Record<Paso['quien'], string> = { ...NOMBRE_ROL, socio: 'Socio', secretaria: 'Secretaria', ayudante: 'Ayudante', cliente: 'Cliente', sistema: 'La app' }

/** Matriz: qué hace cada rol en cada procedimiento */
export function papel(p: Procedimiento, r: RolManual): '' | 'Hace' | 'Aprueba' | 'Apoya' {
  const pasos = p.pasos.filter((x) => x.quien === r)
  if (!pasos.length) return p.roles.includes(r) ? (r === 'ayudante' ? 'Apoya' : 'Hace') : ''
  if (r === 'socio' && pasos.some((x) => /aprueba|autoriza|firma|revisa/i.test(x.que))) return 'Aprueba'
  if (r === 'ayudante') return 'Apoya'
  return 'Hace'
}
