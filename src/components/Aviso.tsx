import { useState, type ReactNode } from 'react'
import { huboPendienteReciente } from '../lib/offline/cola'

export default function Aviso({ tipo, children }: { tipo: 'error' | 'ok' | 'info'; children: ReactNode }) {
  // Si lo último se guardó sin Internet, no se muestra como "confirmado"
  const [pendiente] = useState(() => tipo === 'ok' && huboPendienteReciente())
  if (!children) return null
  if (pendiente || (tipo === 'ok' && huboPendienteReciente())) {
    return (
      <div className="aviso pendiente">
        <strong>Guardado en este equipo, pendiente de sincronizar.</strong> Se enviará solo cuando vuelva Internet
        (míralo en el indicador de conexión). <span className="txt-original">{children}</span>
      </div>
    )
  }
  return <div className={'aviso ' + tipo}>{children}</div>
}
