/** Nombre entendible de cada operación (para el panel de pendientes) */

const FUNCIONES: Record<string, string> = {
  crear_orden: 'Nueva orden de trabajo / venta',
  registrar_pago_combinado: 'Cobro (varias formas de pago)',
  registrar_factura_orden: 'Factura de la orden',
  marcar_factura: 'Factura de la orden',
  dar_credito: 'Venta a crédito',
  taller_cambiar_estado: 'Estado del trabajo (técnico)',
  taller_agregar_repuesto: 'Repuesto usado (técnico)',
  taller_observacion: 'Observación del técnico',
  registrar_devolucion_cliente: 'Devolución del cliente',
  registrar_devolucion_proveedor: 'Devolución al proveedor',
  anular_devolucion: 'Anular devolución',
  crear_compra: 'Compra',
  crear_compra_factura: 'Compra con factura',
  solicitar_pago_compra: 'Pedido de pago a proveedor',
  aprobar_pago_compra: 'Aprobación de pago a proveedor',
  rechazar_pago_compra: 'Rechazo de pago a proveedor',
  aprobar_compra: 'Aprobación de compra',
  registrar_pago_programa: 'Pago del programa',
  anular_pago_programa: 'Anular pago del programa',
  registrar_factura_programa: 'Factura al programa',
  anular_factura_programa: 'Anular factura al programa',
  marcar_enviado_programa: 'Envío al programa',
  cargar_gasto_real: 'Gasto fijo real',
  guardar_presupuesto: 'Presupuesto',
  copiar_presupuesto: 'Copiar presupuesto',
  cerrar_caja: 'Cierre de caja',
  registrar_cierre: 'Cierre de caja',
  ajustar_stock: 'Ajuste de inventario',
  transferir_stock: 'Traspaso entre sucursales',
}
const TABLAS: Record<string, string> = {
  clientes: 'Cliente', vehiculos: 'Vehículo', cilindros: 'Cilindro', ordenes: 'Orden de trabajo', orden_servicios: 'Servicio de la orden',
  orden_repuestos: 'Producto o repuesto de la orden', pagos: 'Cobro', caja_movimientos: 'Movimiento de caja', banco_movimientos: 'Movimiento de banco',
  pagos_egresos: 'Gasto / pago', gastos_fijos: 'Gasto fijo', gasto_conceptos: 'Concepto de gasto', gasto_grupos: 'Grupo de gastos',
  avisos_clientes: 'Aviso a cliente', productos: 'Producto', proveedores: 'Proveedor', servicios: 'Servicio', precios_programa: 'Precio del programa',
  personal: 'Personal', metas: 'Metas', catalogos: 'Lista', cuentas: 'Cuenta', sucursales: 'Sucursal', stock: 'Stock', configuracion: 'Configuración',
}
const ACCION: Record<string, string> = { insert: 'nuevo', upsert: 'guardado', patch: 'cambio' }

export function describir(tipo: string, objeto: string, args: Record<string, unknown>): string {
  if (tipo === 'rpc') {
    const base = FUNCIONES[objeto] ?? objeto.replace(/_/g, ' ')
    const a = (args.args ?? {}) as Record<string, unknown>
    const p = (a.p ?? {}) as Record<string, unknown>
    if (objeto === 'crear_orden' && p.tipo === 'venta') return 'Venta de mostrador'
    if (objeto === 'registrar_pago_combinado' && Array.isArray(a.p_items)) {
      const t = (a.p_items as { monto: number }[]).reduce((s, x) => s + Number(x.monto || 0), 0)
      return `${base}: Bs ${t.toFixed(2)}`
    }
    return base.charAt(0).toUpperCase() + base.slice(1)
  }
  const nombre = TABLAS[objeto] ?? objeto.replace(/_/g, ' ')
  const filas = (args.filas as Record<string, unknown>[] | undefined) ?? []
  const f = filas[0] ?? (args.cambios as Record<string, unknown> | undefined) ?? {}
  const det = (f.nombre ?? f.placa ?? f.detalle ?? f.concepto ?? (f.monto != null ? `Bs ${f.monto}` : f.precio != null ? `Bs ${f.precio}` : '')) as string
  return `${nombre} (${ACCION[tipo] ?? tipo})${det ? ': ' + det : ''}`
}
