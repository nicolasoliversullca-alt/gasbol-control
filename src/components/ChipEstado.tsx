import { ESTADOS } from '../lib/estados'
import type { EstadoOrden } from '../types'

export default function ChipEstado({ estado, anulado }: { estado: EstadoOrden; anulado?: boolean }) {
  if (anulado) return <span className="chip rojo">Anulada</span>
  const e = ESTADOS[estado]
  return <span className={'chip ' + e.chip}>{e.t}</span>
}
