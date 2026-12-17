import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fechaHora, hoyISO, mensajeError } from '../../lib/formato'

type Msg = { t: 'ok' | 'error'; m: string } | null
interface ConteoMes { id: string; sucursal_id: string; sucursal: string; mes: string; asignado_a: string | null; asignado: string | null; estado: 'pendiente' | 'en_curso' | 'cerrado'; cerrado_en: string | null; faltante_bs: number | null; sobrante_bs: number | null; explicacion: string | null; productos: number; contados: number }
interface Item { item_id: string; producto_id: string; codigo: string; nombre: string; categoria: string | null; lleva_serie: boolean; sistema: number; contado: number | null; costo: number; series: string | null }

/** Conteo físico mensual cruzado: cada sucursal la cuenta el socio de la otra */
export default function Conteo({ onMsg }: { onMsg: (m: Msg) => void }) {
  const { perfil, esSocio } = useAuth()
  const [mes, setMes] = useState(hoyISO().slice(0, 7))
  const [lista, setLista] = useState<ConteoMes[] | null>(null)
  const [socios, setSocios] = useState<{ id: string; nombre: string }[]>([])
  const [abierto, setAbierto] = useState<ConteoMes | null>(null)
  const cargar = useCallback(async () => {
    setLista(null)
    const { data, error } = await supabase.rpc('conteos_del_mes', { p_mes: mes + '-01' })
    if (error) onMsg({ t: 'error', m: mensajeError(error) })
    setLista((data as ConteoMes[]) ?? [])
  }, [mes]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar() }, [cargar])
  useEffect(() => { if (esSocio) supabase.from('profiles').select('id, nombre').eq('rol', 'socio').eq('activo', true).then(({ data }) => setSocios(data ?? [])) }, [esSocio])

  async function reasignar(c: ConteoMes, socio: string) {
    const { error } = await supabase.rpc('reasignar_conteo', { p_conteo: c.id, p_socio: socio })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    onMsg({ t: 'ok', m: 'Conteo reasignado.' }); cargar()
  }
  async function empezar(c: ConteoMes) {
    if (c.estado === 'pendiente') {
      const { error } = await supabase.rpc('iniciar_conteo', { p_conteo: c.id })
      if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    }
    setAbierto({ ...c, estado: c.estado === 'pendiente' ? 'en_curso' : c.estado })
  }

  if (abierto) return <Contar c={abierto} onVolver={() => { setAbierto(null); cargar() }} onMsg={onMsg} />

  return (
    <>
      <div className="acciones" style={{ marginTop: 0, marginBottom: 12, alignItems: 'center' }}>
        <label style={{ fontWeight: 700, margin: 0 }}>Mes</label>
        <input type="month" value={mes} max={hoyISO().slice(0, 7)} onChange={(e) => setMes(e.target.value || hoyISO().slice(0, 7))} style={{ width: 'auto' }} />
      </div>
      {!lista ? <div className="cargando">Cargando…</div> : (
        <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(320px,1fr))' }}>
          {lista.map((c) => {
            const mio = c.asignado_a === perfil?.id
            return (
              <div key={c.id} className="tarjeta" style={{ marginBottom: 0, borderColor: c.estado === 'cerrado' ? 'var(--verde)' : mio ? 'var(--rojo)' : undefined }}>
                <div className="encabezado" style={{ marginBottom: 8 }}>
                  <h2 style={{ margin: 0 }}>{c.sucursal}</h2>
                  <span className={'chip ' + (c.estado === 'cerrado' ? 'verde' : c.estado === 'en_curso' ? 'amarillo' : 'rojo')}>{c.estado === 'cerrado' ? 'Cerrado' : c.estado === 'en_curso' ? `Contando ${c.contados}/${c.productos}` : 'Pendiente'}</span>
                </div>
                <p style={{ margin: '0 0 8px' }}>Cuenta: <strong>{c.asignado ?? 'sin asignar'}</strong>{mio && c.estado !== 'cerrado' && <span className="chip rojo" style={{ marginLeft: 6 }}>te toca</span>}</p>
                {c.estado === 'cerrado' && <>
                  <p style={{ margin: '0 0 4px' }}>Faltante: <strong style={{ color: Number(c.faltante_bs) ? 'var(--rojo)' : undefined }}>{bs(c.faltante_bs ?? 0)}</strong> · Sobrante: <strong>{bs(c.sobrante_bs ?? 0)}</strong></p>
                  <p className="ayuda" style={{ margin: 0 }}>Cerrado {fechaHora(c.cerrado_en)}{c.explicacion ? ` · ${c.explicacion}` : ''}</p>
                </>}
                <div className="acciones">
                  {mio && c.estado !== 'cerrado' && <button onClick={() => empezar(c)}>{c.estado === 'pendiente' ? 'Empezar conteo' : 'Seguir contando'}</button>}
                  {c.estado === 'cerrado' && <button className="sec" onClick={() => setAbierto(c)}>Ver resultado</button>}
                  {esSocio && c.estado !== 'cerrado' && (
                    <select value={c.asignado_a ?? ''} onChange={(e) => reasignar(c, e.target.value)} style={{ width: 'auto' }} aria-label="Reasignar conteo">
                      <option value="" disabled>Reasignar…</option>{socios.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                    </select>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <p className="ayuda">Cada mes, cada sucursal se cuenta una vez y la cuenta el socio responsable de la <strong>otra</strong> sucursal (se puede reasignar). Al cerrar el conteo, el stock queda igual a lo contado y la diferencia en cantidad y en bolivianos queda registrada.</p>
    </>
  )
}

function Contar({ c, onVolver, onMsg }: { c: ConteoMes; onVolver: () => void; onMsg: (m: Msg) => void }) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [valores, setValores] = useState<Record<string, string>>({})
  const [verSistema, setVerSistema] = useState(c.estado === 'cerrado')
  const [explicacion, setExplicacion] = useState('')
  const [q, setQ] = useState('')
  const [guardando, setGuardando] = useState(false)
  const cerrado = c.estado === 'cerrado'
  const cargar = useCallback(async () => {
    const { data, error } = await supabase.rpc('conteo_detalle', { p_conteo: c.id })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    const l = (data as Item[]) ?? []; setItems(l)
    setValores(Object.fromEntries(l.map((i) => [i.item_id, i.contado === null ? '' : String(Number(i.contado))])))
  }, [c.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar() }, [cargar])

  const filas = (items ?? []).map((i) => {
    const v = valores[i.item_id]; const cont = v === '' || v === undefined ? null : Number(v)
    const dif = cont === null ? null : cont - Number(i.sistema)
    return { ...i, cont, dif, valor: dif === null ? 0 : dif * Number(i.costo) }
  })
  const vistas = filas.filter((f) => !q || (f.codigo + ' ' + f.nombre).toLowerCase().includes(q.toLowerCase()))
  const faltante = filas.reduce((a, f) => a + (f.valor < 0 ? -f.valor : 0), 0)
  const sobrante = filas.reduce((a, f) => a + (f.valor > 0 ? f.valor : 0), 0)
  const pendientes = filas.filter((f) => f.cont === null).length

  async function guardar(silencioso = false) {
    setGuardando(true)
    const { error } = await supabase.rpc('guardar_conteo', { p_conteo: c.id, p: Object.entries(valores).map(([item_id, contado]) => ({ item_id, contado })) })
    setGuardando(false)
    if (error) { onMsg({ t: 'error', m: mensajeError(error) }); return false }
    if (!silencioso) onMsg({ t: 'ok', m: 'Avance guardado. Puedes seguir después.' })
    return true
  }
  async function cerrar() {
    if (pendientes) return onMsg({ t: 'error', m: `Faltan ${pendientes} producto(s) por contar (pon 0 si no hay).` })
    if ((faltante || sobrante) && !explicacion.trim()) return onMsg({ t: 'error', m: 'Hay diferencias: escribe la explicación.' })
    if (!confirm('¿Cerrar el conteo? El stock de la sucursal quedará igual a lo contado.')) return
    if (!(await guardar(true))) return
    const { data, error } = await supabase.rpc('cerrar_conteo', { p_conteo: c.id, p_explicacion: explicacion })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    const r = data as { faltante: number; sobrante: number }
    onMsg({ t: 'ok', m: `Conteo cerrado. Faltante ${bs(r.faltante)} · sobrante ${bs(r.sobrante)}. El stock quedó igual a lo contado.` }); onVolver()
  }

  return (
    <>
      <div className="encabezado" style={{ marginBottom: 10 }}>
        <div><h2 style={{ margin: 0 }}>Conteo {c.mes.slice(5, 7)}/{c.mes.slice(0, 4)} · {c.sucursal}</h2><p className="ayuda" style={{ margin: 0 }}>{cerrado ? 'Resultado del conteo' : `Cuenta lo que hay físicamente en la sucursal. ${pendientes} producto(s) por contar.`}</p></div>
        <button className="sec" onClick={onVolver}>← Volver</button>
      </div>
      {!items ? <div className="cargando">Cargando…</div> : <>
        <div className="grilla" style={{ marginBottom: 12 }}>
          <div className="indicador"><div className="etq">Productos contados</div><div className="valor">{filas.length - pendientes} / {filas.length}</div></div>
          {verSistema && <><div className="indicador"><div className="etq">Faltante (Bs)</div><div className="valor" style={{ color: faltante ? 'var(--rojo)' : undefined }}>{bs(faltante)}</div></div>
            <div className="indicador"><div className="etq">Sobrante (Bs)</div><div className="valor">{bs(sobrante)}</div></div></>}
        </div>
        <div className="tarjeta">
          <div className="acciones" style={{ marginTop: 0, marginBottom: 10, alignItems: 'center' }}>
            <input placeholder="Buscar producto" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 240 }} />
            {!cerrado && <label style={{ fontWeight: 400, margin: 0 }}><input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={verSistema} onChange={(e) => setVerSistema(e.target.checked)} />Mostrar lo que dice el sistema (mejor contar primero sin mirarlo)</label>}
          </div>
          <div className="tabla-env"><table>
            <thead><tr><th>Código</th><th>Producto</th>{verSistema && <th className="num">Sistema</th>}<th className="num">Contado</th>{verSistema && <><th className="num">Diferencia</th><th className="num">En Bs</th></>}</tr></thead>
            <tbody>{vistas.map((f) => (
              <tr key={f.item_id} style={{ background: verSistema && f.dif ? (f.dif < 0 ? '#fdecee' : '#fff8e1') : undefined }}>
                <td>{f.codigo}</td><td>{f.nombre}{f.lleva_serie && f.series && verSistema && <div className="ayuda">Series en sistema: {f.series}</div>}</td>
                {verSistema && <td className="num">{Number(f.sistema)}</td>}
                <td className="num">{cerrado ? Number(f.cont) : <input type="number" min="0" step="any" style={{ width: 90 }} value={valores[f.item_id] ?? ''} onChange={(e) => setValores({ ...valores, [f.item_id]: e.target.value })} aria-label={`Contado ${f.nombre}`} />}</td>
                {verSistema && <><td className="num" style={{ fontWeight: 700, color: f.dif && f.dif < 0 ? 'var(--rojo)' : undefined }}>{f.dif === null ? '' : (f.dif > 0 ? '+' : '') + f.dif}</td><td className="num">{f.dif ? bs(f.valor) : ''}</td></>}
              </tr>
            ))}</tbody>
          </table></div>
          {!cerrado && <>
            <div className="campo" style={{ marginTop: 12 }}><label>Explicación de las diferencias {(faltante || sobrante) ? '*' : ''}</label><textarea rows={2} value={explicacion} onChange={(e) => setExplicacion(e.target.value)} placeholder="Ej: un filtro se usó en una orden sin anotar" /></div>
            <div className="acciones"><button className="sec" disabled={guardando} onClick={() => guardar()}>Guardar avance</button><button disabled={guardando} onClick={cerrar}>Cerrar conteo</button></div>
          </>}
        </div>
      </>}
    </>
  )
}
