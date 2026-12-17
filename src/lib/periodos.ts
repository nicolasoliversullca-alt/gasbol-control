/** Periodos para los reportes: mensual, trimestral, semestral, anual o personalizado */
export type TipoPeriodo = 'mensual' | 'trimestral' | 'semestral' | 'anual' | 'personalizado'
export type Comparar = 'ninguno' | 'anterior' | 'anio_anterior'
export interface Rango { desde: string; hasta: string; etiqueta: string }

const iso = (d: Date) => d.toISOString().slice(0, 10)
const fin = (a: number, m: number) => iso(new Date(Date.UTC(a, m, 0)))   // m: 1..12 → último día
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** ref = 'YYYY-MM' (mes de referencia); el periodo es el que contiene ese mes */
export function rango(tipo: TipoPeriodo, ref: string, desde?: string, hasta?: string): Rango {
  const [a, m] = ref.split('-').map(Number)
  const tam = tipo === 'mensual' ? 1 : tipo === 'trimestral' ? 3 : tipo === 'semestral' ? 6 : 12
  if (tipo === 'personalizado') return { desde: desde!, hasta: hasta!, etiqueta: `${desde!.split('-').reverse().join('/')} al ${hasta!.split('-').reverse().join('/')}` }
  const ini = Math.floor((m - 1) / tam) * tam + 1
  const r = { desde: `${a}-${String(ini).padStart(2, '0')}-01`, hasta: fin(a, ini + tam - 1) }
  const etiqueta = tipo === 'mensual' ? `${MESES[m - 1]} ${a}` : tipo === 'trimestral' ? `${Math.ceil(ini / 3)}.º trimestre ${a}`
    : tipo === 'semestral' ? `${ini === 1 ? '1.er' : '2.º'} semestre ${a}` : `año ${a}`
  return { ...r, etiqueta }
}

/** Periodo con el que se compara */
export function rangoComparado(tipo: TipoPeriodo, r: Rango, c: Comparar): Rango | null {
  if (c === 'ninguno') return null
  const d = new Date(r.desde + 'T00:00:00Z'), h = new Date(r.hasta + 'T00:00:00Z')
  if (c === 'anio_anterior') {
    const a1 = d.getUTCFullYear() - 1, a2 = h.getUTCFullYear() - 1
    const hh = h.getUTCMonth() === 1 && h.getUTCDate() === 29 ? `${a2}-02-28` : `${a2}-${iso(h).slice(5)}`
    const esFinMes = iso(new Date(h.getTime() + 864e5)).slice(8) === '01'
    return { desde: `${a1}-${iso(d).slice(5)}`, hasta: esFinMes ? fin(a2, h.getUTCMonth() + 1) : hh, etiqueta: 'mismo periodo del año anterior' }
  }
  if (tipo === 'personalizado') {
    const dias = Math.round((h.getTime() - d.getTime()) / 864e5) + 1
    const h2 = new Date(d.getTime() - 864e5), d2 = new Date(h2.getTime() - (dias - 1) * 864e5)
    return { desde: iso(d2), hasta: iso(h2), etiqueta: 'periodo anterior' }
  }
  const tam = tipo === 'mensual' ? 1 : tipo === 'trimestral' ? 3 : tipo === 'semestral' ? 6 : 12
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - tam, 1))
  const prev = rango(tipo, iso(x).slice(0, 7))
  return { ...prev, etiqueta: prev.etiqueta }
}

/** Variación absoluta y porcentual */
export function variacion(actual: number, antes: number): { abs: number; pct: number | null } {
  const abs = Math.round((actual - antes) * 100) / 100
  return { abs, pct: antes !== 0 ? Math.round((abs / Math.abs(antes)) * 1000) / 10 : null }
}
