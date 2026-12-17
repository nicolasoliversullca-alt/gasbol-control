import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { fechaHora } from '../../lib/formato'
import type { EstadoOrden } from '../../types'
import ChipEstado from '../../components/ChipEstado'

interface MiOrden { id: string; numero: number; estado: EstadoOrden; fecha_recibido: string; placa: string; cliente: string; servicio: string; observaciones: string | null; soy_ayudante: boolean; cilindros: string | null }

/** Lista del técnico o ayudante: solo sus órdenes, sin montos */
export default function MisTrabajos({ compacto = false }: { compacto?: boolean }) {
  const { perfil } = useAuth()
  const [lista, setLista] = useState<MiOrden[] | null>(null)
  const nav = useNavigate()

  useEffect(() => {
    supabase.rpc('mis_ordenes').then(({ data }) => setLista((data as MiOrden[]) ?? []))
  }, [])

  const pendientes = (lista ?? []).filter((o) => o.estado === 'recibido' || o.estado === 'en_trabajo')
  const hechas = (lista ?? []).filter((o) => !(o.estado === 'recibido' || o.estado === 'en_trabajo'))

  return (
    <>
      {!compacto && <div className="encabezado"><div><h1>Mis trabajos</h1><p>{perfil?.nombre} · órdenes asignadas a ti</p></div></div>}
      {lista === null ? <div className="cargando">Cargando…</div> : (
        <>
          {pendientes.length === 0 && <div className="tarjeta vacio">No tienes trabajos pendientes. 👍</div>}
          {pendientes.map((o) => (
            <div key={o.id} className="tarjeta clic" style={{ cursor: 'pointer', borderLeft: `5px solid ${o.estado === 'en_trabajo' ? 'var(--amarillo)' : 'var(--rojo)'}` }} onClick={() => nav(`/ordenes/${o.id}`)}>
              <div className="encabezado" style={{ marginBottom: 4 }}>
                <h2 style={{ margin: 0 }}>{o.placa} <span className="ayuda">N° {o.numero}</span></h2>
                <ChipEstado estado={o.estado} />
              </div>
              <div><strong>{o.servicio}</strong>{o.cilindros && ` · ${o.cilindros}`}{o.soy_ayudante && <span className="chip" style={{ marginLeft: 6 }}>Ayudante</span>}</div>
              <div className="ayuda">{o.cliente} · recibido {fechaHora(o.fecha_recibido)}</div>
              {o.observaciones && <div style={{ marginTop: 6 }}>📝 {o.observaciones}</div>}
            </div>
          ))}
          {hechas.length > 0 && (
            <>
              <h3 style={{ marginTop: 18 }}>Terminados en los últimos 3 días</h3>
              <div className="tabla-env"><table><tbody>
                {hechas.map((o) => (
                  <tr key={o.id} className="clic" onClick={() => nav(`/ordenes/${o.id}`)}>
                    <td><strong>{o.placa}</strong></td><td>{o.servicio}</td><td><ChipEstado estado={o.estado} /></td>
                  </tr>
                ))}
              </tbody></table></div>
            </>
          )}
        </>
      )}
    </>
  )
}
