import { Link } from 'react-router-dom'
import { bs } from '../lib/formato'
import type { PuntoEquilibrio } from '../types'

/** ¿Hoy cubrimos los gastos? Verde si la ganancia del día alcanza el gasto fijo del día */
export default function Semaforo({ d, enlace = false }: { d: PuntoEquilibrio; enlace?: boolean }) {
  const sinGastos = Number(d.gasto_dia) <= 0
  const color = sinGastos ? 'var(--suave)' : d.cubre_hoy ? 'var(--verde)' : 'var(--rojo)'
  const fondo = sinGastos ? '#f4f4f4' : d.cubre_hoy ? '#e9f6ec' : '#fdecee'
  const avance = sinGastos ? 0 : Math.min(100, Math.round((Number(d.ganancia_hoy) / Number(d.gasto_dia)) * 100))
  return (
    <div className="tarjeta" style={{ marginBottom: 0, borderColor: color, borderWidth: 2 }}>
      <div className="encabezado" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{d.sucursal}</h2>
        <span className="chip" style={{ background: fondo, color }}>{sinGastos ? 'Faltan los gastos fijos' : d.cubre_hoy ? 'HOY CUBRIMOS' : 'TODAVÍA NO CUBRIMOS'}</span>
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <div><div className="ayuda">Mantenimientos hoy</div><div style={{ fontSize: '2rem', fontWeight: 800, color }}>{d.mant_hoy}<span style={{ fontSize: '1rem', color: 'var(--suave)' }}> / {d.minimo_mantenimientos ?? '—'} mínimo</span></div></div>
        <div><div className="ayuda">Ganancia de hoy</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{bs(d.ganancia_hoy)}</div></div>
        <div><div className="ayuda">Gasto fijo del día</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{bs(d.gasto_dia)}</div></div>
      </div>
      <div style={{ height: 10, background: '#eee', borderRadius: 6, margin: '10px 0 6px', overflow: 'hidden' }}>
        <div style={{ width: `${avance}%`, height: '100%', background: color }} />
      </div>
      <div className="ayuda">
        {sinGastos ? <>Carga los gastos fijos del mes para calcular el punto de equilibrio{enlace && <> → <Link to="/costos?p=gastos">Costos › Gastos fijos</Link></>}.</>
          : <>Cada mantenimiento deja {bs(d.margen_mantenimiento)} de ganancia ({d.margen_fuente === 'historial' ? `promedio de ${d.margen_ordenes} órdenes de los últimos 60 días` : 'según el precio base; se ajusta solo con 3 o más órdenes'}).
            En el mes: ganancia {bs(d.ganancia_mes)} de {bs(d.gasto_mes)} de gastos fijos.</>}
      </div>
    </div>
  )
}

