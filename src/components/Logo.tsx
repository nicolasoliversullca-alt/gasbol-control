import { useIdentidad } from '../hooks/useIdentidad'

/** Logo de la empresa (el que subió el administrador); si no hay, el nombre en texto */
export default function Logo({ claro = false, sub = true, version }: { claro?: boolean; sub?: boolean; version?: 'principal' | 'horizontal' | 'oscuro' }) {
  const { empresa, logo } = useIdentidad()
  const url = logo(version ?? (claro ? 'horizontal' : 'oscuro')) ?? (!claro ? null : null)
  if (url) {
    return (
      <div className={'logo con-imagen' + (claro ? ' claro' : '')}>
        <img src={url} alt={empresa.nombre} />
        {sub && <small>APP DE CONTROL</small>}
      </div>
    )
  }
  // logo en texto: "GasBol" en dos colores si el nombre empieza así
  const n = empresa.nombre || 'GasBol'
  const m = /^gasbol/i.test(n)
  return (
    <div className={'logo' + (claro ? ' claro' : '')}>
      {m ? <><span className="gas">{n.slice(0, 3)}</span><span className="bol">{n.slice(3)}</span></> : <span className="bol">{n}</span>}
      {sub && <small>{(empresa.razon_social?.replace(n, '').trim() || '').toUpperCase()}{empresa.razon_social?.replace(n, '').trim() ? ' · ' : ''}APP DE CONTROL</small>}
    </div>
  )
}
