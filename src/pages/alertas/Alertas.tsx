import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { mensajeError } from '../../lib/formato'
import Aviso from '../../components/Aviso'
import type { Alerta } from '../../types'

const NIVEL: Record<string, [string, string]> = { alta: ['Urgente', 'rojo'], media: ['Revisar', 'amarillo'], baja: ['Aviso', ''] }

export default function Alertas() {
  const [lista, setLista] = useState<Alerta[] | null>(null)
  const [error, setError] = useState('')
  const cargar = useCallback(async () => {
    const { data, error } = await supabase.rpc('mis_alertas')
    if (error) setError(mensajeError(error))
    setLista((data as Alerta[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])
  async function atender(a: Alerta) {
    const { error } = await supabase.rpc('atender_alerta', { p_clave: a.clave })
    if (error) return setError(mensajeError(error))
    setLista((l) => (l ?? []).filter((x) => x.clave !== a.clave))
  }
  return (
    <>
      <div className="encabezado"><div><h1>Alertas</h1><p>Lo que necesita tu atención hoy</p></div><button className="sec" onClick={cargar}>Actualizar</button></div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {!lista ? <div className="cargando">Cargando…</div> : lista.length === 0 ? <div className="tarjeta"><p style={{ margin: 0 }}>No hay alertas pendientes. 👍</p></div> : (
        <div style={{ display: 'grid', gap: 10 }}>
          {lista.map((a) => (
            <div key={a.clave} className="tarjeta" style={{ marginBottom: 0, borderLeft: `5px solid ${a.nivel === 'alta' ? 'var(--rojo)' : a.nivel === 'media' ? '#f0a500' : '#bbb'}` }}>
              <div className="encabezado" style={{ marginBottom: 0, alignItems: 'center' }}>
                <div><span className={'chip ' + NIVEL[a.nivel][1]}>{NIVEL[a.nivel][0]}</span> <strong>{a.titulo}</strong>{a.sucursal && <span className="ayuda"> · {a.sucursal}</span>}
                  <div style={{ marginTop: 4 }}>{a.detalle}</div></div>
                <div className="acciones" style={{ marginTop: 0 }}>
                  {a.enlace && <Link className="boton chico" to={a.enlace}>Ir</Link>}
                  <button className="sec chico" onClick={() => atender(a)}>Marcar atendida</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="ayuda">Las alertas se calculan al momento. "Marcar atendida" la oculta solo para ti; si el problema sigue, algunas vuelven a aparecer al día siguiente.</p>
    </>
  )
}
