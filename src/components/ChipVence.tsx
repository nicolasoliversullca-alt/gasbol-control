import { diasHasta, fecha } from '../lib/formato'

/** Muestra una fecha de vencimiento con color según cuántos días faltan */
export default function ChipVence({ f, aviso = 10 }: { f: string | null; aviso?: number }) {
  const d = diasHasta(f)
  if (d === null) return <span className="ayuda">—</span>
  const clase = d < 0 ? 'rojo' : d <= aviso ? 'amarillo' : 'verde'
  const txt = d < 0 ? `vencido hace ${-d} d` : d === 0 ? 'hoy' : `en ${d} d`
  return <span title={txt}><span className={'chip ' + clase}>{fecha(f)}</span> <span className="ayuda">{txt}</span></span>
}
