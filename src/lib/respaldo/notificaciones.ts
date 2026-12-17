/** Servicio de notificaciones: la pantalla escucha el progreso y los resultados de los respaldos */
export type Evento =
  | { tipo: 'progreso'; titulo: string; paso: string; pct: number; silencioso: boolean }
  | { tipo: 'exito'; titulo: string; detalle: { fecha: Date; ubicacion: string; archivo: string; tamano: number }; silencioso: boolean }
  | { tipo: 'error'; titulo: string; mensaje: string; reintentar?: () => void; silencioso: boolean }
  | { tipo: 'estado' }
  | { tipo: 'fin' }
type Oyente = (e: Evento) => void
const oyentes = new Set<Oyente>()
export function escuchar(f: Oyente) { oyentes.add(f); return () => { oyentes.delete(f) } }
export function emitir(e: Evento) { oyentes.forEach((f) => f(e)) }
export const tamanoLegible = (b: number) => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`
