import { useEffect, useState } from 'react'
import { escuchar, tamanoLegible, type Evento } from '../lib/respaldo/notificaciones'
import { fechaHora } from '../lib/formato'

/** Ventana de progreso y avisos de los respaldos (se ve en toda la app de los socios) */
export default function AvisoRespaldo() {
  const [ev, setEv] = useState<Evento | null>(null)
  const [mini, setMini] = useState<Evento | null>(null)
  useEffect(() => escuchar((e) => {
    if (e.tipo === 'estado') return
    if (e.tipo === 'fin') { setMini((m) => (m?.tipo === 'progreso' ? null : m)); return }
    if (e.tipo === 'progreso') { if (e.silencioso) setMini(e); else setEv(e); return }
    if (e.silencioso && e.tipo === 'exito') { setMini(e); setTimeout(() => setMini((m) => (m === e ? null : m)), 6000); return }
    setEv(e)
  }), [])
  return (
    <>
      {mini && (
        <div className="respaldo-mini vidrio" role="status">
          {mini.tipo === 'progreso' && <><strong>Respaldo automático</strong> · {mini.paso}<div className="barra"><div style={{ width: mini.pct + '%' }} /></div></>}
          {mini.tipo === 'exito' && <><strong>✓ {mini.titulo}</strong><div className="ayuda">{mini.detalle.archivo} · {tamanoLegible(mini.detalle.tamano)}</div></>}
          {mini.tipo === 'error' && <><strong>{mini.titulo}</strong><div className="ayuda">{mini.mensaje}</div></>}
          {mini.tipo !== 'progreso' && <button className="sec chico" onClick={() => setMini(null)}>Cerrar</button>}
        </div>
      )}
      {ev && (
        <div className="fondo-modal" style={{ zIndex: 80 }}>
          <div className="modal" style={{ maxWidth: 520 }}>
            {ev.tipo === 'progreso' && <>
              <h2>{ev.titulo}</h2><p>{ev.paso}</p>
              <div className="barra grande"><div style={{ width: ev.pct + '%' }} /></div>
              <p className="ayuda">Puedes seguir mirando la app; no cierres esta pestaña hasta que termine.</p>
            </>}
            {ev.tipo === 'exito' && <>
              <h2 style={{ color: 'var(--verde)' }}>✓ {ev.titulo}</h2>
              <table><tbody>
                <tr><td>Fecha y hora</td><td><strong>{fechaHora(ev.detalle.fecha.toISOString())}</strong></td></tr>
                <tr><td>Ubicación</td><td>{ev.detalle.ubicacion}</td></tr>
                <tr><td>Archivo</td><td style={{ wordBreak: 'break-all' }}>{ev.detalle.archivo}</td></tr>
                <tr><td>Tamaño</td><td>{tamanoLegible(ev.detalle.tamano)}</td></tr>
              </tbody></table>
              <div className="acciones"><button onClick={() => setEv(null)}>Aceptar</button></div>
            </>}
            {ev.tipo === 'error' && <>
              <h2 style={{ color: 'var(--peligro)' }}>{ev.titulo}</h2>
              <p>{ev.titulo.startsWith('No se pudo completar el respaldo') ? 'La aplicación permanecerá abierta para proteger tu información.' : ''}</p>
              <div className="aviso error">{ev.mensaje}</div>
              <p className="ayuda">Los respaldos anteriores no se tocaron. El error quedó anotado en el historial de respaldos.</p>
              <div className="acciones">
                {ev.reintentar && <button onClick={() => { const r = ev.reintentar!; setEv(null); r() }}>Intentar de nuevo</button>}
                <button className="sec" onClick={() => setEv(null)}>Cerrar</button>
              </div>
            </>}
          </div>
        </div>
      )}
    </>
  )
}
