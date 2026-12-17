/** Indicador de conexión (5 colores) + panel de operaciones pendientes */
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../hooks/useAuth'
import { supabase } from '../lib/supabase'
import { actualizar, encolar, listar, CON_PROBLEMA, PENDIENTES, type Operacion } from '../lib/offline/cola'
import { escuchar, estadoServidor, dispositivo } from '../lib/offline/red'
import { estadoSync, probarServidor, sincronizar } from '../lib/offline/sync'
import Modal from './Modal'

type Color = 'verde' | 'amarillo' | 'rojo' | 'azul' | 'gris'
const TEXTO: Record<Color, string> = {
  verde: 'Conectado y sincronizado',
  amarillo: 'Sincronizando…',
  rojo: 'Sin conexión',
  azul: 'Con pendientes por enviar',
  gris: 'Conexión desconocida',
}
const ESTADO_OP: Record<string, { t: string; c: string }> = {
  pendiente: { t: 'Guardado en este equipo · falta enviar', c: 'azul' },
  enviando: { t: 'Enviando…', c: 'amarillo' },
  error: { t: 'No se pudo enviar · se reintenta sola', c: 'amarillo' },
  aplicado: { t: 'Confirmado por el servidor', c: 'verde' },
  rechazado: { t: 'Rechazado por el servidor', c: 'rojo' },
  conflicto: { t: 'Conflicto: otra persona cambió el mismo dato', c: 'rojo' },
  dudosa: { t: 'Por revisar: se cortó la conexión al enviar', c: 'rojo' },
  revisada: { t: 'Revisada', c: 'gris' },
  descartada: { t: 'Descartada', c: 'gris' },
}
const hora = (s?: string | null) => (s ? new Date(s).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' }) : '—')

export function useConexion() {
  const { session } = useAuth()
  const usuario = session?.user.id
  const [ops, setOps] = useState<Operacion[]>([])
  const [, setTic] = useState(0)
  const leer = useCallback(() => {
    setTic((t) => t + 1)
    if (usuario) void listar(usuario).then(setOps).catch(() => {})
  }, [usuario])
  useEffect(() => {
    leer()
    const quitar = escuchar(leer)
    const t = setInterval(leer, 15_000)
    return () => { quitar(); clearInterval(t) }
  }, [leer])
  const s = estadoSync()
  const pendientes = ops.filter((o) => PENDIENTES.includes(o.estado)).length
  const problemas = ops.filter((o) => CON_PROBLEMA.includes(o.estado)).length
  const serv = estadoServidor()
  const color: Color = s.sincronizando ? 'amarillo' : serv === 'caido' ? 'rojo' : pendientes ? 'azul' : serv === 'ok' ? 'verde' : 'gris'
  return { color, ops, pendientes, problemas, sync: s, leer }
}

export default function Conexion({ compacto = false }: { compacto?: boolean }) {
  const { color, pendientes, problemas, sync } = useConexion()
  const [abierto, setAbierto] = useState(false)
  // al cargar se prueba si el servidor responde
  useEffect(() => { void probarServidor() }, [])
  return (
    <>
      <button type="button" className={'conexion ' + color + (compacto ? ' compacto' : '')} onClick={() => setAbierto(true)}
        title={TEXTO[color] + (pendientes ? ` · ${pendientes} pendiente(s)` : '')}>
        <span className="punto" />
        {!compacto && <span className="txt">{TEXTO[color]}{sync.sincronizando && sync.total ? ` ${sync.hechas}/${sync.total}` : ''}</span>}
        {pendientes > 0 && <span className="cuenta azul">{pendientes}</span>}
        {problemas > 0 && <span className="cuenta rojo" title="Necesitan revisión">!{problemas}</span>}
      </button>
      {abierto && createPortal(<PanelConexion onCerrar={() => setAbierto(false)} />, document.body)}
    </>
  )
}

function PanelConexion({ onCerrar }: { onCerrar: () => void }) {
  const { esSocio } = useAuth()
  const { color, ops, pendientes, problemas, sync, leer } = useConexion()
  const [msg, setMsg] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [servidor, setServidor] = useState<Record<string, unknown>[] | null>(null)
  const [verHistorial, setVerHistorial] = useState(false)

  const cargarServidor = useCallback(() => {
    if (!esSocio) return
    void supabase.rpc('sync_problemas', { p_dias: 30 }).then(({ data, error }) => setServidor(error ? null : ((data as Record<string, unknown>[]) ?? [])))
  }, [esSocio])
  useEffect(() => { cargarServidor() }, [cargarServidor])

  const enviarAhora = async () => {
    setOcupado(true); setMsg(null)
    const ok = await probarServidor()
    if (!ok) setMsg('No hay conexión con el servidor. Se enviará sola cuando vuelva.')
    else { const n = await sincronizar(); setMsg(n ? `Se confirmaron ${n} operación(es).` : 'No había nada para enviar o hubo un problema (ver la lista).') }
    setOcupado(false); leer(); cargarServidor()
  }
  const marcarRevisada = async (op: Operacion, nota: string) => {
    setOcupado(true); setMsg(null)
    if (op.estado !== 'dudosa') {
      const { error } = await supabase.rpc('sync_marcar_revisada', { p_op: op.id, p_nota: nota })
      if (error) { setMsg('No se pudo marcar (necesita Internet): ' + error.message); setOcupado(false); return }
    }
    await actualizar(op.id, { estado: op.estado === 'dudosa' ? 'descartada' : 'revisada', error: (op.error ? op.error + ' · ' : '') + nota })
    setOcupado(false); leer(); cargarServidor()
  }
  // Solo un socio decide pisar el cambio de otra persona (nunca se hace solo)
  const aplicarIgual = async (op: Operacion) => {
    if (!confirm('Se reemplazará el valor que puso la otra persona por el tuyo. ¿Continuar?')) return
    setOcupado(true)
    await encolar({ id: crypto.randomUUID(), usuario: op.usuario, dispositivo: dispositivo(), creado: new Date().toISOString(), tipo: 'patch', objeto: op.objeto,
      args: { ...op.args, antes: null }, descripcion: op.descripcion + ' (aplicado igual por decisión de un socio)' })
    await marcarRevisada(op, 'Un socio decidió aplicar el cambio igual')
    await sincronizar(); setOcupado(false); leer()
  }
  const reenviarDudosa = async (op: Operacion) => {
    if (!confirm('Antes de reenviar, revisa en la pantalla que NO se haya guardado ya (para no duplicar). ¿Reenviar?')) return
    await actualizar(op.id, { estado: 'pendiente', error: null }); leer(); void sincronizar()
  }

  const activas = ops.filter((o) => PENDIENTES.includes(o.estado) || CON_PROBLEMA.includes(o.estado))
  const historial = ops.filter((o) => !activas.includes(o)).reverse().slice(0, 40)

  return (
    <Modal titulo="Conexión y sincronización" onCerrar={onCerrar} ancho>
      <div className={'estado-conexion ' + color}>
        <span className="punto" /> <strong>{TEXTO[color]}</strong>
        {sync.sincronizando && <span> · {sync.hechas} de {sync.total}</span>}
      </div>
      {sync.sincronizando && sync.total > 0 && <div className="barra-progreso"><div style={{ width: `${(100 * sync.hechas) / sync.total}%` }} /></div>}
      <div className="grilla-datos">
        <div><small>Pendientes de enviar</small><strong>{pendientes}</strong></div>
        <div><small>Necesitan revisión</small><strong className={problemas ? 'rojo-txt' : ''}>{problemas}</strong></div>
        <div><small>Última sincronización</small><strong>{hora(sync.ultima)}</strong></div>
        <div><small>Este equipo</small><strong>{dispositivo()}</strong></div>
      </div>
      {sync.error && <div className="aviso error">{sync.error}</div>}
      {msg && <div className="aviso info">{msg}</div>}
      <p className="nota">
        Lo que registres sin Internet queda <strong>guardado en este equipo</strong> (cifrado) y se envía solo al volver la conexión.
        Mientras tanto aparece como <em>pendiente</em>: no está confirmado hasta que el servidor lo acepte.
      </p>
      <div className="botones-fila">
        <button onClick={enviarAhora} disabled={ocupado}>Enviar ahora</button>
        <button className="sec" onClick={() => setVerHistorial((v) => !v)}>{verHistorial ? 'Ocultar historial' : 'Ver historial'}</button>
      </div>

      <h3>En este equipo</h3>
      {!activas.length && <p className="nota">No hay nada pendiente ni con problemas.</p>}
      {activas.map((o) => <FilaOp key={o.id} o={o} ocupado={ocupado} esSocio={esSocio}
        onRevisada={(n) => marcarRevisada(o, n)} onAplicarIgual={() => aplicarIgual(o)} onReenviar={() => reenviarDudosa(o)} />)}

      {verHistorial && (<>
        <h3>Historial reciente</h3>
        {historial.map((o) => <FilaOp key={o.id} o={o} ocupado esSocio={false} />)}
      </>)}

      {esSocio && servidor && (<>
        <h3>Problemas de todos los equipos (últimos 30 días)</h3>
        {!servidor.length && <p className="nota">Ningún equipo tiene operaciones rechazadas o en conflicto.</p>}
        {servidor.map((p) => (
          <div key={String(p.id)} className={'fila-op ' + (p.resuelto ? 'gris' : 'rojo')}>
            <div><strong>{String(p.descripcion ?? p.objeto)}</strong> <small>· {String(p.usuario ?? '')} · {String(p.dispositivo ?? '')}</small></div>
            <small>Hecho: {hora(p.creado_local as string)} · Recibido: {hora(p.recibido as string)} · {p.estado === 'conflicto' ? 'Conflicto' : 'Rechazado'}{p.resuelto ? ' · revisado' : ''}</small>
            {!!p.error && <div className="error-op">{String(p.error)}</div>}
            {!!p.nota && <small>Nota: {String(p.nota)}</small>}
            {!p.resuelto && <div className="botones-fila"><button className="sec chico" disabled={ocupado} onClick={async () => {
              const n = prompt('Nota de la revisión (qué se hizo):') ?? ''
              const { error } = await supabase.rpc('sync_marcar_revisada', { p_op: p.id, p_nota: n || 'Revisado por un socio' })
              setMsg(error ? error.message : 'Marcada como revisada.'); cargarServidor()
            }}>Marcar revisada</button></div>}
          </div>
        ))}
      </>)}
    </Modal>
  )
}

function FilaOp({ o, ocupado, esSocio, onRevisada, onAplicarIgual, onReenviar }: {
  o: Operacion; ocupado: boolean; esSocio: boolean
  onRevisada?: (nota: string) => void; onAplicarIgual?: () => void; onReenviar?: () => void
}) {
  const e = ESTADO_OP[o.estado] ?? { t: o.estado, c: 'gris' }
  const dif = (o.resultado as { diferencias?: Record<string, { antes: unknown; ahora: unknown; mio: unknown }> } | undefined)?.diferencias
  return (
    <div className={'fila-op ' + e.c}>
      <div><strong>{o.descripcion}</strong></div>
      <small>Hecho en este equipo: {hora(o.creado)} · <span className={'chip ' + e.c}>{e.t}</span>{o.sincronizado ? ` · ${hora(o.sincronizado)}` : ''}</small>
      {o.error && <div className="error-op">{o.error}</div>}
      {o.estado === 'conflicto' && dif && (
        <table className="tabla-dif"><thead><tr><th>Dato</th><th>Valor al cambiarlo</th><th>Ahora en el servidor</th><th>Tu cambio</th></tr></thead>
          <tbody>{Object.entries(dif).map(([k, v]) => <tr key={k}><td>{k}</td><td>{String(v.antes ?? '—')}</td><td>{String(v.ahora ?? '—')}</td><td>{String(v.mio ?? '—')}</td></tr>)}</tbody>
        </table>
      )}
      {o.estado === 'conflicto' && (
        <div className="botones-fila">
          {esSocio && <button className="chico" disabled={ocupado} onClick={onAplicarIgual}>Aplicar mi cambio igual</button>}
          <button className="sec chico" disabled={ocupado} onClick={() => onRevisada?.('Se mantuvo el valor del servidor')}>Dejar el valor del servidor</button>
          {!esSocio && <small>Si tu cambio era el correcto, avisa a un socio.</small>}
        </div>
      )}
      {o.estado === 'rechazado' && (
        <div className="botones-fila"><button className="sec chico" disabled={ocupado} onClick={() => onRevisada?.('Revisado: no se aplicó')}>Entendido, marcar revisada</button>
          <small>No se guardó. Corrige y vuelve a registrarlo si corresponde.</small></div>
      )}
      {o.estado === 'dudosa' && (
        <div className="botones-fila">
          <button className="chico" disabled={ocupado} onClick={onReenviar}>Reenviar</button>
          <button className="sec chico" disabled={ocupado} onClick={() => onRevisada?.('Ya estaba guardado; no se reenvió')}>Ya está guardado, descartar</button>
        </div>
      )}
    </div>
  )
}

/** Mensaje flotante cuando termina una sincronización */
export function AvisoSincronizado() {
  const [n, setN] = useState(0)
  useEffect(() => {
    const f = (e: Event) => { setN((e as CustomEvent<number>).detail); setTimeout(() => setN(0), 12_000) }
    window.addEventListener('gasbol:sincronizado', f)
    return () => window.removeEventListener('gasbol:sincronizado', f)
  }, [])
  if (!n) return null
  return (
    <div className="toast-sync">
      ✔ {n} operación(es) hechas sin Internet ya fueron confirmadas por el servidor.
      <button className="chico" onClick={() => window.location.reload()}>Actualizar pantalla</button>
      <button className="sec chico" onClick={() => setN(0)}>×</button>
    </div>
  )
}
