import type { ReactNode } from 'react'

export default function Modal({ titulo, onCerrar, children, ancho = false }: { titulo: string; onCerrar: () => void; children: ReactNode; ancho?: boolean }) {
  return (
    <div className="fondo-modal" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className={'modal' + (ancho ? ' ancho' : '')} role="dialog" aria-modal="true">
        <button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
        <h2>{titulo}</h2>
        {children}
      </div>
    </div>
  )
}
