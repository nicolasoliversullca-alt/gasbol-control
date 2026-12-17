export type Rol = 'socio' | 'secretaria' | 'tecnico' | 'ayudante'
export type Puesto = 'gerencia' | 'contabilidad' | 'compras' | 'ventas' | 'encargado'
export const PUESTOS: { valor: Puesto; etiqueta: string; ayuda: string }[] = [
  { valor: 'gerencia', etiqueta: 'Gerencia', ayuda: 'Ve todo y los reportes financieros de las dos sucursales' },
  { valor: 'contabilidad', etiqueta: 'Contabilidad', ayuda: 'Finanzas, cuentas por cobrar y pagar, presupuesto e impuestos de las dos sucursales' },
  { valor: 'compras', etiqueta: 'Compras', ayuda: 'Compras, proveedores, devoluciones a proveedores e inventario' },
  { valor: 'ventas', etiqueta: 'Ventas', ayuda: 'Clientes, órdenes, cobros y devoluciones de clientes' },
  { valor: 'encargado', etiqueta: 'Encargado de sucursal', ayuda: 'Opera su sucursal y ve sus reportes' },
]

export const ROLES: { valor: Rol; etiqueta: string }[] = [
  { valor: 'socio', etiqueta: 'Socio administrador' },
  { valor: 'secretaria', etiqueta: 'Secretaria' },
  { valor: 'tecnico', etiqueta: 'Técnico' },
  { valor: 'ayudante', etiqueta: 'Ayudante' },
]

export interface Perfil {
  id: string
  email: string | null
  nombre: string | null
  telefono: string | null
  rol: Rol
  sucursal_id: string | null
  activo: boolean
  es_principal: boolean
  permisos: Partial<Record<string, 'ver' | 'editar'>>
  creado: string
  puesto?: Puesto | null
  fondo_personal?: string | null
  fondo_ajuste?: 'cover' | 'contain' | 'auto'
  bienvenida_vista?: boolean
  debe_cambiar_clave?: boolean
}

export interface Sucursal {
  id: string
  nombre: string
  direccion: string | null
  tope_caja_chica: number
  dias_trabajo_mes: number
  costo_hora_mo: number
  socio_responsable: string | null
  activa: boolean
}

export interface Configuracion {
  id: number
  limite_compra_doble: number
  fondo_minimo: number
  dias_aviso: number
  dias_pago_programa: number
  hora_cierre: string
  plantilla_whatsapp: string
  iva_pct: number
  it_pct: number
  costo_sin_credito_fiscal: boolean
  base_reparto: 'ventas' | 'unidades' | 'gastos_propios'
  dias_credito_cliente: number
}

export type TipoCatalogo = 'origen' | 'tipo_cliente' | 'tipo_kit' | 'tamano_cilindro'
export const CATALOGOS: { tipo: TipoCatalogo; titulo: string; ejemplo: string }[] = [
  { tipo: 'origen', titulo: 'Cómo nos conoció', ejemplo: 'Ej: TikTok' },
  { tipo: 'tipo_cliente', titulo: 'Tipo de cliente', ejemplo: 'Ej: Mototaxi' },
  { tipo: 'tipo_kit', titulo: 'Tipo de kit', ejemplo: 'Ej: 6.ª generación' },
  { tipo: 'tamano_cilindro', titulo: 'Tamaño de cilindro', ejemplo: 'Ej: 90 litros' },
]

export interface Catalogo {
  id: string
  tipo: TipoCatalogo
  valor: string
  orden: number
  activo: boolean
}

export interface Cliente {
  id: string
  nombre: string
  whatsapp: string
  origen: string | null
  tipo: string | null
  observaciones: string | null
  anulado: boolean
  motivo_anulacion: string | null
  creado: string
}

export interface Vehiculo {
  id: string
  cliente_id: string
  placa: string
  marca: string | null
  modelo: string | null
  tipo_kit: string | null
  tamano_cilindro: string | null
  nro_cilindro: string | null
  fecha_conversion: string | null
  ult_mantenimiento: string | null
  ult_recalificacion: string | null
  prox_mantenimiento: string | null
  prox_recalificacion: string | null
  sucursal_id: string | null
  observaciones: string | null
  anulado: boolean
  motivo_anulacion: string | null
  creado: string
  clientes?: Cliente | null
  cilindros?: Cilindro[]
}

export interface Cilindro {
  id: string
  vehiculo_id: string
  posicion: number
  tamano: string | null
  nro_serie: string | null
  ult_recalificacion: string | null
  prox_recalificacion: string | null
  activo: boolean
  motivo_baja: string | null
}

export interface Servicio {
  id: string
  nombre: string
  precio_base: number
  minutos_mo: number
  costo_mo: number
  meses_proximo: number
  actualiza: 'conversion' | 'mantenimiento' | 'recalificacion' | 'ninguno'
  activo: boolean
  orden: number
}

export interface Producto {
  id: string
  codigo: string
  nombre: string
  categoria: string | null
  costo: number
  precio: number
  lleva_serie: boolean
  activo: boolean
}

export interface Stock {
  id: string
  producto_id: string
  sucursal_id: string
  cantidad: number
  minimo: number
}

export interface Auditoria {
  id: number
  tabla: string
  registro_id: string | null
  accion: string
  antes: Record<string, unknown> | null
  despues: Record<string, unknown> | null
  usuario: string | null
  fecha: string
}

export type EstadoOrden = 'recibido' | 'en_trabajo' | 'terminado' | 'enviado_programa' | 'cobrado' | 'entregado'

export interface Orden {
  id: string
  numero: number
  tipo: 'taller' | 'venta'
  sucursal_id: string
  vehiculo_id: string | null
  cliente_id: string | null
  cliente_nombre: string | null
  servicio_id: string | null
  servicios_texto: string | null
  cilindros_ids: string[]
  tecnico_id: string | null
  ayudante_id: string | null
  precio: number
  es_programa: boolean
  monto_programa: number
  pagado: number
  costo_repuestos: number
  estado: EstadoOrden
  observaciones: string | null
  obs_tecnico: string | null
  fecha_recibido: string
  fecha_en_trabajo: string | null
  fecha_terminado: string | null
  fecha_enviado_programa: string | null
  fecha_cobrado: string | null
  fecha_entregado: string | null
  anulado: boolean
  motivo_anulacion: string | null
  credito: boolean
  credito_vence: string | null
  con_factura: boolean
  nro_factura: string | null
  monto_facturado?: number | null
  factura_registrada?: boolean
  vehiculos?: { placa: string; tipo_kit: string | null } | null
  clientes?: { nombre: string; whatsapp: string } | null
  servicios?: { nombre: string; actualiza: string } | null
}

export interface Repuesto {
  id: string
  orden_id: string
  producto_id: string
  cantidad: number
  costo_unitario: number
  precio_unitario: number
  vendido: boolean
  nro_serie: string | null
  anulado: boolean
  motivo_anulacion: string | null
  creado: string
  productos?: { codigo: string; nombre: string } | null
}

export interface Pago {
  id: string
  orden_id: string
  sucursal_id: string
  monto: number
  forma: 'efectivo' | 'qr' | 'deposito'
  cuenta_id: string | null
  tipo: 'adelanto' | 'saldo' | 'total'
  fecha: string
  usuario: string | null
  creado: string
  anulado: boolean
  motivo_anulacion: string | null
  ordenes?: { numero: number; tipo: string; vehiculos?: { placa: string } | null; cliente_nombre: string | null; clientes?: { nombre: string } | null } | null
}

export interface CajaMovimiento {
  id: string
  sucursal_id: string
  tipo: 'gasto_caja_chica' | 'reposicion_caja_chica' | 'deposito_banco' | 'pago_efectivo' | 'pago_qr'
  origen: 'efectivo' | 'qr' | 'externo' | null
  monto: number
  concepto: string
  concepto_id: string | null
  cuenta_id: string | null
  comprobante: string | null
  fecha: string
  usuario: string | null
  creado: string
  anulado: boolean
  motivo_anulacion: string | null
}

export interface Cierre {
  id: string
  sucursal_id: string
  fecha: string
  saldo_inicial: number
  efectivo_cobrado: number
  qr_cobrado: number
  deposito_cobrado: number
  depositos_banco: number
  esperado: number
  contado: number
  diferencia: number
  explicacion: string | null
  estado: 'pendiente_socio' | 'cerrado' | 'devuelto'
  secretaria_id: string | null
  firma_secretaria: string | null
  socio_id: string | null
  firma_socio: string | null
  comentario_socio: string | null
  cuenta_qr_id: string | null
  qr_saldo_inicial: number
  qr_entradas: number
  qr_salidas: number
  qr_esperado: number
  qr_banco: number | null
  qr_diferencia: number | null
  pagos_efectivo: number
  repos_efectivo: number
  qr_pagos: number
  cc_saldo_final: number
}

export interface ProductoOrden { id: string; codigo: string; nombre: string; lleva_serie: boolean; precio: number | null; stock: number }

export interface OrdenServicio {
  id: string
  orden_id: string
  servicio_id: string
  precio: number
  monto_programa: number
  costo_mo?: number
  anulado: boolean
  motivo_anulacion: string | null
  creado: string
  servicios?: { nombre: string; actualiza: string } | null
}

export interface PrecioPrograma {
  id: string
  servicio_id: string
  precio_total: number
  paga_programa: number
  vigente_desde: string
  observaciones: string | null
  creado: string
}

export type TipoCuenta = 'qr_sucursal' | 'programa' | 'ahorro' | 'otra'
export const TIPOS_CUENTA: Record<TipoCuenta, string> = {
  qr_sucursal: 'QR de sucursal', programa: 'Cuenta del programa', ahorro: 'Ahorro (utilidades)', otra: 'Otra',
}
export interface Cuenta {
  id: string
  nombre: string
  tipo: TipoCuenta
  banco: string | null
  numero: string | null
  sucursal_id: string | null
  saldo_inicial: number
  fecha_inicio: string
  activa: boolean
}
export interface CuentaSaldo { id: string; nombre: string; tipo: TipoCuenta; banco: string | null; numero: string | null; sucursal_id: string | null; saldo: number; activa: boolean }
export interface CuentaSimple { id: string; nombre: string; tipo: TipoCuenta; sucursal_id: string | null }

export interface GastoGrupo { id: string; nombre: string; descripcion: string | null; orden: number; activo: boolean }
export interface GastoConcepto { id: string; grupo_id: string; nombre: string; descripcion: string | null; tipo: 'producto' | 'servicio'; orden: number; activo: boolean }

export interface PuntoEquilibrio {
  sucursal_id: string; sucursal: string; fecha: string
  gasto_mes: number; dias_trabajo_mes: number; gasto_dia: number
  margen_mantenimiento: number; margen_fuente: 'historial' | 'precio base'; margen_ordenes: number
  minimo_mantenimientos: number | null
  mant_hoy: number; ordenes_hoy: number; ventas_hoy: number; ganancia_hoy: number; cubre_hoy: boolean
  mant_mes: number; ventas_mes: number; ganancia_mes: number; resultado_mes: number
}
export interface GastoFijo { id: string; sucursal_id: string | null; concepto_id: string; detalle: string | null; monto_mensual: number; dia_pago: number; vigente_desde: string; vigente_hasta: string | null }
export type ResultadoAviso = 'avisado' | 'agendo' | 'no_responde' | 'ya_no_tiene' | 'otro'
export const RESULTADOS_AVISO: { v: ResultadoAviso; t: string; dias: number | null }[] = [
  { v: 'avisado', t: 'Avisado (le llegó el mensaje)', dias: 3 },
  { v: 'agendo', t: 'Agendó / viene al taller', dias: null },
  { v: 'no_responde', t: 'No responde', dias: 2 },
  { v: 'ya_no_tiene', t: 'Ya no tiene el vehículo', dias: null },
  { v: 'otro', t: 'Otro (anotar en la nota)', dias: 7 },
]
export interface PorAvisar {
  vehiculo_id: string; placa: string; cliente_id: string; cliente: string; whatsapp: string
  sucursal_id: string | null; sucursal: string | null; tipo: 'mantenimiento' | 'recalificacion'; fecha_vence: string; dias: number
  cilindros: string | null; ultimo_resultado: ResultadoAviso | null; ultimo_aviso: string | null; ultima_nota: string | null; avisos: number
}

export interface CobroPrograma {
  id: string; orden_id: string; numero: number; sucursal_id: string; sucursal: string; placa: string | null; cliente: string | null; servicios: string | null
  monto: number; fecha_envio: string; dias: number; estado: 'enviado' | 'observado' | 'pagado'; observacion: string | null; fecha_observado: string | null
  documentos: string[]; pago_id: string | null; monto_pagado: number | null; fecha_pago: string | null; estado_orden: string
}
export interface FacturaPrograma {
  id: string; numero_factura: string; fecha: string; monto: number; sucursal_id: string | null; sucursal: string
  observaciones: string | null; comprobante: string | null; anulado: boolean; motivo_anulacion: string | null; creado: string
  ordenes: number; ordenes_texto: string | null; ordenes_monto: number; cobrado: number; pendientes: number
  estado: 'pendiente' | 'parcial' | 'pagada' | 'anulada'; dias: number; fecha_ultimo_pago: string | null; cobros: string[]; pagos: string[]
}
export interface ResumenPrograma { por_cobrar: number; ordenes: number; observadas: number; dias_promedio: number; mas_30: number; pagado_mes: number; por_enviar: number; por_enviar_monto: number }
export interface Proveedor { id: string; nombre: string; nit: string | null; telefono: string | null; contacto: string | null; activo: boolean
  razon_social: string | null; direccion: string | null; correo: string | null; condicion_pago: 'contado' | 'credito'; dias_credito: number; notas: string | null }
export interface ProveedorResumen extends Proveedor { compras: number; comprado: number; saldo: number; vencido: number; ultima_compra: string | null }
export interface CompraFila {
  id: string; numero: number; fecha: string; sucursal_id: string; sucursal: string; proveedor: string; tipo: 'inventario' | 'gasto'; concepto: string | null
  detalle: string | null; monto_total: number; pagado: number; fecha_pago_prevista: string | null; estado: 'por_aprobar' | 'aprobada' | 'rechazada' | 'anulada'
  necesita_dos: boolean; aprobado1: string | null; aprobado2: string | null; recibida: boolean; registrado_por: string | null; motivo: string | null
  comprobante: string | null; aprobado1_id: string | null
  proveedor_id: string; notas_credito: number; saldo: number; con_factura: boolean; nro_factura: string | null; fecha_factura: string | null
  fecha_vencimiento: string | null; forma_pago: 'contado' | 'credito'; descuento: number; credito_fiscal: number; devuelto: number
}
export interface GastoFijoMes { id: string; sucursal: string; concepto: string; detalle: string | null; monto: number; dia_pago: number; vence: string; pagado: number; saldo: number; estado: 'pagado' | 'pendiente' | 'vencido' }
export interface FlujoSemana { n: number; desde: string; hasta: string; programa: number; gastos_fijos: number; compras: number }
export interface FlujoDetalle { tipo: 'programa' | 'gasto_fijo' | 'compra'; concepto: string; monto: number; fecha: string; atrasado: boolean; observado?: boolean; por_aprobar?: boolean }
export interface Flujo { hoy: string; fondo_minimo: number; dias_pago_programa: number; bancos: number; efectivo: number; saldo_inicial: number; clientes_semana: number; semanas: FlujoSemana[]; detalle: FlujoDetalle[] }

export interface SucursalReunion {
  sucursal: string; ventas: number; ganancia: number; gasto_fijo: number; resultado: number; mantenimientos: number; minimo_diario: number | null
  dias_trabajados: number; dias_cubiertos: number; meta_ventas: number; meta_mant: number; dif_caja: number; cierres_con_dif: number
  faltante_inventario: number | null; avisos: { vehiculos: number; volvieron: number; agendaron: number; avisos: number }
}
export interface ResumenReunion {
  mes: string; hasta: string; sucursales: SucursalReunion[]; programa: ResumenPrograma; flujo: Flujo
  servicios: { servicio: string; cantidad: number; ingresos: number; repuestos: number; mano_obra: number; ganancia: number }[]
  gastos: { grupo: string; monto: number }[]
}
export interface Personal { id: string; nombre: string; puesto: string; sucursal_id: string | null; usuario_id: string | null; telefono: string | null; fecha_ingreso: string | null; sueldo: number; funciones: string | null; activo: boolean }
export interface Alerta { clave: string; tipo: string; nivel: 'alta' | 'media' | 'baja'; titulo: string; detalle: string; enlace: string | null; sucursal: string | null }

// ---- Mejoras financieras ----
export interface CxcFila { tipo: 'cliente' | 'programa'; ref_id: string; numero: number; sucursal: string; deudor: string; telefono: string | null; detalle: string
  fecha: string; vence: string; total: number; cobrado: number; saldo: number; dias: number; tramo: string; credito: boolean }
export interface CxpFila { compra_id: string; numero: number; sucursal: string; proveedor_id: string; proveedor: string; nro_factura: string | null; fecha: string
  vence: string; total: number; pagado: number; notas_credito: number; saldo: number; dias: number; tramo: string; forma_pago: string; estado: string }
export interface DevolucionFila { id: string; numero: number; fecha: string; tipo: 'cliente' | 'proveedor'; sucursal: string; referencia: string; motivo: string
  forma: string; monto: number; importe: number; detalle: string | null; usuario: string | null; anulado: boolean; motivo_anulacion: string | null }
export interface PresupuestoFila { grupo_id: string; grupo: string; fijos: number; adicional: number; presupuesto: number; gasto_real: number; diferencia: number; pct: number | null }
export interface RentaFila { clave: string; nombre: string; clase: string | null; unidades: number; ventas: number; devoluciones: number; impuestos: number
  ventas_netas: number; costo: number; utilidad_bruta: number; margen_bruto: number | null; gasto_asignado: number; utilidad: number; margen: number | null; ordenes: number }
export interface EstadoResultados { desde: string; hasta: string; ordenes: number; unidades: number; ventas: number; ventas_programa: number; ventas_particular: number
  devoluciones: number; iva: number; it: number; impuestos: number; ventas_netas: number; costo_ventas: number; utilidad_bruta: number; margen_bruto: number | null
  gastos: { grupo: string; monto: number }[]; gastos_total: number; utilidad_operativa: number; margen_operativo: number | null; punto_equilibrio: number | null }
export interface FlujoReal { entradas: { concepto: string; monto: number }[]; total_entradas: number; salidas: { concepto: string; monto: number }[]; total_salidas: number; neto: number }
export interface ImpuestosPeriodo { iva_pct: number; it_pct: number; ventas_facturadas: number; facturas_emitidas: number; base_ventas: number; debito_fiscal: number; it: number
  compras_facturadas: number; credito_fiscal: number; ajuste_devoluciones: number; iva_a_pagar: number; saldo_a_favor: number; total_estimado: number }
