import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { mensajeError } from '../../lib/formato'
import type { EstadoOrden } from '../../types'
import Aviso from '../../components/Aviso'
import ChipEstado from '../../components/ChipEstado'
import AgregarRepuesto from '../../components/AgregarRepuesto'
import ModalMotivo from '../../components/ModalMotivo'

interface DatosTaller {
  id: string; numero: number; estado: EstadoOrden; sucursal_id: string; placa: string; tipo_kit: string | null
  cliente: string; servicio: string; observaciones: string | null; obs_tecnico: string | null; soy_ayudante: boolean
  cilindros: { posicion: number; tamano: string | null; nro_serie: string | null }[]
  repuestos: { id: string; producto: string; codigo: string; cantidad: number; nro_serie: string | null; anulado: boolean; vendido: boolean; mio: boolean }[]
}

/** Vista del técnico o ayudante (celular): sin precios ni cobros */
export default function TrabajoTecnico() {
  const { id } = useParams()
  const [d, setD] = useState<DatosTaller | null>(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [obs, setObs] = useState('')
  const [anular, setAnular] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.rpc('orden_taller', { p_orden: id })
    if (error) { setError(mensajeError(error)); return }
    setD(data as DatosTaller); setObs((data as DatosTaller).obs_tecnico ?? '')
  }, [id])
  useEffect(() => { cargar() }, [cargar])

  async function llamar(fn: string, args: Record<string, unknown>, texto: string) {
    setError(''); setOk('')
    const { error } = await supabase.rpc(fn, args)
    if (error) { setError(mensajeError(error)); window.scrollTo(0, 0); return false }
    setOk(texto); await cargar(); return true
  }

  if (error && !d) return <div className="tarjeta"><h2>No disponible</h2><p>{error}</p><Link to="/ordenes">Volver a mis trabajos</Link></div>
  if (!d) return <div className="cargando">Cargando…</div>
  const abierta = d.estado === 'recibido' || d.estado === 'en_trabajo'

  return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/ordenes">← Mis trabajos</Link></p>
      <div className="encabezado">
        <div><h1>{d.placa} <ChipEstado estado={d.estado} /></h1><p>N° {d.numero} · {d.cliente}{d.soy_ayudante && ' · eres ayudante'}</p></div>
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {ok && <Aviso tipo="ok">{ok}</Aviso>}

      <div className="tarjeta">
        <h2 style={{ marginBottom: 4 }}>{d.servicio}</h2>
        {d.tipo_kit && <div className="ayuda">Kit {d.tipo_kit}</div>}
        {d.cilindros.length > 0 && <p style={{ margin: '8px 0 0' }}><strong>Recalificar:</strong> {d.cilindros.map((c) => `Cilindro ${c.posicion}${c.tamano ? ` (${c.tamano})` : ''}${c.nro_serie ? ` N° ${c.nro_serie}` : ''}`).join(' · ')}</p>}
        {d.observaciones && <p style={{ margin: '8px 0 0' }}>📝 {d.observaciones}</p>}
        {!d.soy_ayudante && abierta && (
          <div className="acciones">
            {d.estado === 'recibido' && <button style={{ fontSize: '1.05rem', padding: '12px 18px' }} onClick={() => llamar('taller_cambiar_estado', { p_orden: d.id, p_estado: 'en_trabajo' }, 'Trabajo empezado.')}>▶ Empezar trabajo</button>}
            {d.estado === 'en_trabajo' && <button style={{ fontSize: '1.05rem', padding: '12px 18px' }} onClick={() => llamar('taller_cambiar_estado', { p_orden: d.id, p_estado: 'terminado' }, 'Trabajo terminado. La secretaria ya lo ve listo.')}>✔ Marcar terminado</button>}
          </div>
        )}
      </div>

      <div className="tarjeta">
        <h2>Repuestos y productos de la orden</h2>
        {d.repuestos.length === 0 ? <p className="ayuda">Todavía no anotaste repuestos.</p> : (
          <div className="tabla-env" style={{ marginBottom: 10 }}><table><tbody>
            {d.repuestos.map((r) => (
              <tr key={r.id} className={r.anulado ? 'anulado' : ''}>
                <td>{r.producto} {r.nro_serie && <span className="ayuda">N° {r.nro_serie}</span>} {r.vendido && <span className="chip">vendido al cliente</span>}</td>
                <td className="num">× {Number(r.cantidad)}</td>
                <td>{r.mio && !r.anulado && abierta && <button className="sec chico" onClick={() => setAnular(r.id)}>Quitar</button>}</td>
              </tr>
            ))}
          </tbody></table></div>
        )}
        {abierta ? (
          <AgregarRepuesto sucursalId={d.sucursal_id} verPrecio={false} onAgregar={async (p, cantidad, serie) => {
            const { error } = await supabase.rpc('taller_agregar_repuesto', { p_orden: d.id, p_producto: p.id, p_cantidad: cantidad, p_serie: serie || null })
            if (error) throw error
            setOk('Repuesto anotado.'); await cargar()
          }} />
        ) : <p className="ayuda">La orden ya está terminada. Si falta un repuesto, avisa a la secretaria.</p>}
      </div>

      <div className="tarjeta">
        <h2>Observaciones del técnico</h2>
        <textarea rows={3} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Qué encontraste, qué se cambió, qué recomendar al cliente…" />
        <div className="acciones"><button className="sec" onClick={() => llamar('taller_observacion', { p_orden: d.id, p_texto: obs }, 'Observación guardada.')}>Guardar observación</button></div>
      </div>

      {anular && (
        <ModalMotivo titulo="Quitar repuesto" boton="Quitar" ayuda="El repuesto vuelve al stock y queda registrado."
          onCerrar={() => setAnular(null)}
          onConfirmar={async (m) => { await llamar('taller_anular_repuesto', { p_linea: anular, p_motivo: m }, 'Repuesto quitado.'); setAnular(null) }} />
      )}
    </>
  )
}
