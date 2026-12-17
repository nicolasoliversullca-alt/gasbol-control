import { useNavigate } from 'react-router-dom'
import Icono, { type NombreIcono } from './Icono'

export type TipoOrden = 'particular' | 'mostrador' | 'programa'

const TIPOS: { tipo: TipoOrden; titulo: string; ayuda: string; ico: NombreIcono }[] = [
  { tipo: 'particular', titulo: 'Cliente particular', ayuda: 'Trabajo en el taller que paga el cliente', ico: 'particular' },
  { tipo: 'mostrador', titulo: 'Venta de mostrador', ayuda: 'Venta de productos, sin vehículo', ico: 'mostrador' },
  { tipo: 'programa', titulo: 'Programa del gobierno', ayuda: 'Precios fijos del programa', ico: 'programa' },
]

/** Los tres botones grandes para elegir qué se va a registrar */
export default function TiposOrden({ actual, vehiculo, grande }: { actual: TipoOrden | null; vehiculo?: string | null; grande?: boolean }) {
  const nav = useNavigate()
  const ir = (t: TipoOrden) => {
    if (t === actual) return
    if (t === 'mostrador') return nav('/ordenes/venta')
    const q = new URLSearchParams({ tipo: t })
    if (vehiculo) q.set('vehiculo', vehiculo)
    nav('/ordenes/nueva?' + q.toString(), { replace: actual !== null })
  }
  return (
    <div className={'tipos-orden' + (grande ? ' grande' : '') + (actual ? ' con-eleccion' : '')} role="group" aria-label="Tipo de registro">
      {TIPOS.map((t) => (
        <button key={t.tipo} type="button" data-ico="-" aria-pressed={actual === t.tipo}
          className={'tipo-orden ' + t.tipo + (actual === t.tipo ? ' elegido' : '')} onClick={() => ir(t.tipo)}>
          <Icono n={t.ico} tam={grande ? 30 : 22} />
          <span className="t">{t.titulo}{grande && <small>{t.ayuda}</small>}</span>
        </button>
      ))}
    </div>
  )
}
