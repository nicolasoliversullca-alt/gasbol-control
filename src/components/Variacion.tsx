import { bs } from '../lib/formato'
import { variacion } from '../lib/periodos'

/** Muestra la diferencia con el periodo comparado: en Bs y en %. "menosEsMejor" para gastos. */
export default function Variacion({ actual, antes, menosEsMejor, pct }: { actual: number; antes: number | null | undefined; menosEsMejor?: boolean; pct?: boolean }) {
  if (antes == null) return null
  const v = variacion(Number(actual), Number(antes))
  if (v.abs === 0) return <span className="ayuda">sin cambio</span>
  const bueno = menosEsMejor ? v.abs < 0 : v.abs > 0
  return (
    <span className={bueno ? 'var-sube' : 'var-baja'} style={{ fontSize: '.8rem' }}>
      {v.abs > 0 ? '▲' : '▼'} {pct ? `${Math.abs(v.abs).toFixed(1)} pts` : bs(Math.abs(v.abs))}{!pct && v.pct != null && ` (${v.pct > 0 ? '+' : ''}${v.pct} %)`}
    </span>
  )
}
