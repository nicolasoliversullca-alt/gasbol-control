import { hoyISO } from '../lib/formato'
import { rango, rangoComparado, type Comparar, type Rango, type TipoPeriodo } from '../lib/periodos'

export interface Periodo { tipo: TipoPeriodo; ref: string; desde: string; hasta: string; comparar: Comparar }
export const periodoInicial = (): Periodo => ({ tipo: 'mensual', ref: hoyISO().slice(0, 7), desde: hoyISO().slice(0, 8) + '01', hasta: hoyISO(), comparar: 'anterior' })
export const rangosDe = (p: Periodo): { actual: Rango; antes: Rango | null } => {
  const actual = rango(p.tipo, p.ref, p.desde, p.hasta)
  return { actual, antes: rangoComparado(p.tipo, actual, p.comparar) }
}

/** Selector de periodo (mensual, trimestral, semestral, anual o personalizado) y con qué comparar */
export default function ElegirPeriodo({ p, set, sinComparar }: { p: Periodo; set: (p: Periodo) => void; sinComparar?: boolean }) {
  return (
    <>
      <div className="campo"><label>Periodo</label>
        <select value={p.tipo} onChange={(e) => set({ ...p, tipo: e.target.value as TipoPeriodo })}>
          <option value="mensual">Mensual</option><option value="trimestral">Trimestral</option><option value="semestral">Semestral</option>
          <option value="anual">Anual</option><option value="personalizado">Fechas a elección</option>
        </select></div>
      {p.tipo === 'personalizado' ? (
        <>
          <div className="campo"><label>Desde</label><input type="date" value={p.desde} max={p.hasta} onChange={(e) => set({ ...p, desde: e.target.value })} /></div>
          <div className="campo"><label>Hasta</label><input type="date" value={p.hasta} min={p.desde} onChange={(e) => set({ ...p, hasta: e.target.value })} /></div>
        </>
      ) : p.tipo === 'anual' ? (
        <div className="campo"><label>Año</label><input type="number" min="2020" max="2100" value={p.ref.slice(0, 4)} onChange={(e) => set({ ...p, ref: `${e.target.value}-01` })} /></div>
      ) : (
        <div className="campo"><label>{p.tipo === 'mensual' ? 'Mes' : 'Un mes del periodo'}</label><input type="month" value={p.ref} onChange={(e) => e.target.value && set({ ...p, ref: e.target.value })} /></div>
      )}
      {!sinComparar && (
        <div className="campo"><label>Comparar con</label>
          <select value={p.comparar} onChange={(e) => set({ ...p, comparar: e.target.value as Comparar })}>
            <option value="anterior">El periodo anterior</option><option value="anio_anterior">El mismo periodo del año anterior</option><option value="ninguno">No comparar</option>
          </select></div>
      )}
    </>
  )
}
