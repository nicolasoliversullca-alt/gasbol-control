import type { EstadoOrden } from '../types'

export const ESTADOS: Record<EstadoOrden, { t: string; chip: string }> = {
  recibido: { t: 'Recibido', chip: '' },
  en_trabajo: { t: 'En trabajo', chip: 'amarillo' },
  terminado: { t: 'Terminado', chip: 'verde' },
  enviado_programa: { t: 'Enviado al programa', chip: 'amarillo' },
  cobrado: { t: 'Cobrado', chip: 'verde' },
  entregado: { t: 'Entregado', chip: 'negro' },
}

export const FORMAS: Record<string, string> = { efectivo: 'Efectivo', qr: 'QR', deposito: 'Depósito' }
export const TIPOS_PAGO: Record<string, string> = { adelanto: 'Pago a cuenta', saldo: 'Saldo', total: 'Pago total' }

/** Lo que todavía debe pagar el cliente */
export function saldoCliente(o: { precio: number; es_programa: boolean; monto_programa: number; pagado: number }): number {
  return Math.max(Number(o.precio) - (o.es_programa ? Number(o.monto_programa) : 0) - Number(o.pagado), 0)
}

export const nombreCliente = (o: { clientes?: { nombre: string } | null; cliente_nombre: string | null }) =>
  o.clientes?.nombre ?? o.cliente_nombre ?? '—'
