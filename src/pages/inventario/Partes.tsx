import { useCallback, useEffect, useState, type FormEvent } from 'react'
// la librería de Excel se descarga solo al importar un archivo
let XLSX: typeof import('xlsx')
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { fechaHora, mensajeError } from '../../lib/formato'
import type { Producto } from '../../types'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'

type Msg = { t: 'ok' | 'error'; m: string } | null
const listaSeries = (t: string) => t.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)

/** Pedir (o, si es socio, aplicar) un ajuste de stock */
export function PedirAjuste({ producto, sucursalId, onCerrar, onListo }: { producto: Producto; sucursalId: string; onCerrar: () => void; onListo: (m: string) => void }) {
  const { esSocio, nombreSucursal } = useAuth()
  const [f, setF] = useState({ sentido: 'mas' as 'mas' | 'menos', cantidad: '1', motivo: '', inicial: false, series: '' })
  const [elegidas, setElegidas] = useState<string[]>([])
  const [disp, setDisp] = useState<string[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (producto.lleva_serie) supabase.rpc('series_disponibles', { p_producto: producto.id, p_sucursal: sucursalId }).then(({ data }) => setDisp((data as string[]) ?? []))
  }, [producto, sucursalId])

  async function guardar(e: FormEvent) {
    e.preventDefault(); setError('')
    const n = Number(f.cantidad) * (f.sentido === 'menos' ? -1 : 1)
    const series = producto.lleva_serie ? (f.sentido === 'mas' ? listaSeries(f.series) : elegidas) : []
    if (producto.lleva_serie && series.length !== Math.abs(n)) return setError(`Indica ${Math.abs(n)} número(s) de serie (hay ${series.length}).`)
    const { data, error } = await supabase.rpc('pedir_ajuste', { p_sucursal: sucursalId, p_producto: producto.id, p_cantidad: n, p_motivo: f.inicial ? `Stock inicial${f.motivo ? ': ' + f.motivo : ''}` : f.motivo, p_inicial: f.inicial, p_series: series })
    if (error) return setError(mensajeError(error))
    onListo(String(data))
  }
  return (
    <Modal titulo={`Ajuste · ${producto.nombre} · ${nombreSucursal(sucursalId)}`} onCerrar={onCerrar}>
      <form onSubmit={guardar}>
        {error && <div className="aviso error">{error}</div>}
        <div className="campos">
          <div className="campo"><label>¿Qué pasa? *</label>
            <select value={f.sentido} onChange={(e) => setF({ ...f, sentido: e.target.value as 'mas' | 'menos', inicial: false })}>
              <option value="mas">Sumar al stock</option><option value="menos">Restar del stock</option>
            </select></div>
          <div className="campo"><label>Cantidad *</label><input type="number" step="any" min="0.01" required value={f.cantidad} onChange={(e) => setF({ ...f, cantidad: e.target.value })} /></div>
          {esSocio && f.sentido === 'mas' && <div className="campo ancho"><label style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={f.inicial} onChange={(e) => setF({ ...f, inicial: e.target.checked })} />Es la carga del stock inicial</label></div>}
          <div className="campo ancho"><label>Motivo {f.inicial ? '' : '*'}</label><input required={!f.inicial} value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} placeholder={f.sentido === 'menos' ? 'Ej: se rompió al instalar / devolución al proveedor' : 'Ej: devolución de un cliente'} /></div>
          {producto.lleva_serie && f.sentido === 'mas' && <div className="campo ancho"><label>Números de serie * (separados por coma)</label><textarea rows={2} value={f.series} onChange={(e) => setF({ ...f, series: e.target.value })} placeholder="CIL-1001, CIL-1002" /></div>}
          {producto.lleva_serie && f.sentido === 'menos' && <div className="campo ancho"><label>¿Cuál(es) sale(n)? *</label>
            {disp.length === 0 ? <p className="ayuda">No hay series registradas en esta sucursal.</p> : disp.map((x) => (
              <label key={x} style={{ fontWeight: 400, display: 'inline-block', marginRight: 12 }}><input type="checkbox" style={{ width: 'auto', marginRight: 4 }} checked={elegidas.includes(x)} onChange={(e) => setElegidas(e.target.checked ? [...elegidas, x] : elegidas.filter((y) => y !== x))} />{x}</label>))}
          </div>}
        </div>
        <p className="ayuda">{esSocio ? 'Como socio, el ajuste se aplica al guardar.' : 'El ajuste queda pendiente hasta que lo apruebe un socio.'}</p>
        <div className="acciones"><button>{esSocio ? 'Aplicar ajuste' : 'Pedir ajuste'}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}

const TIPO_MOV: Record<string, string> = { compra: 'Compra', uso: 'Usado en orden', venta: 'Venta', traspaso_salida: 'Traspaso enviado', traspaso_entrada: 'Traspaso recibido', ajuste: 'Ajuste', anulacion: 'Devuelto (anulación)', conteo: 'Conteo físico', stock_inicial: 'Stock inicial' }
interface Mov { id: number; fecha: string; tipo: string; cantidad: number; referencia: string | null; orden_id: string | null; usuario: string | null; productos: { codigo: string; nombre: string } | null; sucursales: { nombre: string } | null }

/** Kardex: entradas y salidas de stock */
export function Movimientos() {
  const { esSocio, sucursales } = useAuth()
  const [prods, setProds] = useState<Producto[]>([])
  const [prod, setProd] = useState('')
  const [suc, setSuc] = useState('')
  const [lista, setLista] = useState<Mov[] | null>(null)
  const [nombres, setNombres] = useState<Record<string, string>>({})
  useEffect(() => { supabase.from('productos').select('*').order('nombre').then(({ data }) => setProds((data as Producto[]) ?? [])) }, [])
  useEffect(() => {
    setLista(null)
    let q = supabase.from('movimientos_inventario').select('id, fecha, tipo, cantidad, referencia, orden_id, usuario, productos(codigo, nombre), sucursales(nombre)').order('fecha', { ascending: false }).limit(300)
    if (prod) q = q.eq('producto_id', prod)
    if (suc) q = q.eq('sucursal_id', suc)
    q.then(async ({ data }) => {
      const l = (data as unknown as Mov[]) ?? []; setLista(l)
      const ids = [...new Set(l.map((x) => x.usuario).filter(Boolean))] as string[]
      if (ids.length) { const { data: us } = await supabase.from('profiles').select('id, nombre').in('id', ids); setNombres(Object.fromEntries((us ?? []).map((u) => [u.id, u.nombre]))) }
    })
  }, [prod, suc])
  return (
    <div className="tarjeta">
      <div className="acciones" style={{ marginTop: 0, marginBottom: 10 }}>
        <select value={prod} onChange={(e) => setProd(e.target.value)} style={{ maxWidth: 320 }}><option value="">Todos los productos</option>{prods.map((p) => <option key={p.id} value={p.id}>{p.codigo} · {p.nombre}</option>)}</select>
        {esSocio && <select value={suc} onChange={(e) => setSuc(e.target.value)} style={{ width: 'auto' }}><option value="">Todas las sucursales</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>}
      </div>
      {!lista ? <div className="cargando">Cargando…</div> : (
        <div className="tabla-env"><table>
          <thead><tr><th>Fecha</th><th>Producto</th>{esSocio && <th>Sucursal</th>}<th>Movimiento</th><th className="num">Cantidad</th><th>Detalle</th><th>Usuario</th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={7} className="ayuda">Sin movimientos.</td></tr>}
            {lista.map((m) => (
              <tr key={m.id}><td>{fechaHora(m.fecha)}</td><td>{m.productos?.codigo} · {m.productos?.nombre}</td>{esSocio && <td>{m.sucursales?.nombre}</td>}<td>{TIPO_MOV[m.tipo] ?? m.tipo}</td>
                <td className="num" style={{ fontWeight: 700, color: Number(m.cantidad) < 0 ? 'var(--rojo)' : 'var(--verde)' }}>{Number(m.cantidad) > 0 ? '+' : ''}{Number(m.cantidad)}</td>
                <td>{m.orden_id ? <Link to={`/ordenes/${m.orden_id}`}>{m.referencia}</Link> : m.referencia}</td><td>{m.usuario ? nombres[m.usuario] ?? '' : ''}</td></tr>
            ))}
          </tbody>
        </table></div>
      )}
      <p className="ayuda">Muestra los últimos 300 movimientos. Filtra por producto para ver su historia completa.</p>
    </div>
  )
}

interface Tras { id: string; numero: number; origen_id: string; destino_id: string; estado: string; nota: string | null; enviado_en: string; recibido_en: string | null; motivo_anulacion: string | null
  traspaso_items: { cantidad: number; series: string[]; productos: { codigo: string; nombre: string } | null }[] }
interface ItemT { producto_id: string; cantidad: string; series: string[] }

export function Traspasos({ onMsg }: { onMsg: (m: Msg) => void }) {
  const { esSocio, perfil, sucursales, nombreSucursal, puede } = useAuth()
  const editar = puede('inventario', 'editar')
  const [lista, setLista] = useState<Tras[]>([])
  const [prods, setProds] = useState<Producto[]>([])
  const [stock, setStock] = useState<{ producto_id: string; sucursal_id: string; cantidad: number }[]>([])
  const [nuevo, setNuevo] = useState<{ origen: string; destino: string; nota: string; items: ItemT[] } | null>(null)
  const [disp, setDisp] = useState<Record<string, string[]>>({})
  const [anular, setAnular] = useState<Tras | null>(null)
  const [error, setError] = useState('')
  const cargar = useCallback(async () => {
    const { data } = await supabase.from('traspasos').select('*, traspaso_items(cantidad, series, productos(codigo, nombre))').order('numero', { ascending: false }).limit(100)
    setLista((data as unknown as Tras[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])
  async function abrir() {
    const [{ data: p }, { data: s }] = await Promise.all([supabase.from('productos').select('*').eq('activo', true).order('nombre'), supabase.from('stock').select('producto_id, sucursal_id, cantidad')])
    setProds((p as Producto[]) ?? []); setStock(s ?? []); setError(''); setDisp({})
    const ori = esSocio ? sucursales[0]?.id ?? '' : perfil?.sucursal_id ?? ''
    setNuevo({ origen: ori, destino: sucursales.find((x) => x.id !== ori)?.id ?? '', nota: '', items: [{ producto_id: '', cantidad: '1', series: [] }] })
  }
  const hay = (prod: string) => Number(stock.find((x) => x.producto_id === prod && x.sucursal_id === nuevo?.origen)?.cantidad ?? 0)
  async function elegirProd(i: number, id: string) {
    const pr = prods.find((x) => x.id === id)
    setNuevo({ ...nuevo!, items: nuevo!.items.map((it, j) => j === i ? { producto_id: id, cantidad: '1', series: [] } : it) })
    if (pr?.lleva_serie) { const { data } = await supabase.rpc('series_disponibles', { p_producto: id, p_sucursal: nuevo!.origen }); setDisp((d) => ({ ...d, [id]: (data as string[]) ?? [] })) }
  }
  const setItem = (i: number, x: Partial<ItemT>) => setNuevo({ ...nuevo!, items: nuevo!.items.map((it, j) => j === i ? { ...it, ...x } : it) })
  async function enviar(e: FormEvent) {
    e.preventDefault(); setError('')
    const items = nuevo!.items.filter((i) => i.producto_id).map((i) => {
      const pr = prods.find((x) => x.id === i.producto_id)
      return { producto_id: i.producto_id, cantidad: pr?.lleva_serie ? i.series.length : Number(i.cantidad), series: i.series }
    })
    const { data, error } = await supabase.rpc('enviar_traspaso', { p: { origen_id: nuevo!.origen, destino_id: nuevo!.destino, nota: nuevo!.nota, items } })
    if (error) return setError(mensajeError(error))
    setNuevo(null); onMsg({ t: 'ok', m: `Traspaso N° ${data} enviado. El stock salió de ${nombreSucursal(nuevo!.origen)}; entra a ${nombreSucursal(nuevo!.destino)} cuando lo reciban.` }); cargar()
  }
  async function recibir(t: Tras) {
    if (!confirm(`¿Llegó todo lo del traspaso N° ${t.numero}?`)) return
    const { error } = await supabase.rpc('recibir_traspaso', { p_traspaso: t.id })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    onMsg({ t: 'ok', m: `Traspaso N° ${t.numero} recibido: el stock entró a ${nombreSucursal(t.destino_id)}.` }); cargar()
  }
  async function confirmarAnular(motivo: string) {
    const { error } = await supabase.rpc('anular_traspaso', { p_traspaso: anular!.id, p_motivo: motivo })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setAnular(null); onMsg({ t: 'ok', m: 'Traspaso anulado: el stock volvió a la sucursal de origen.' }); cargar()
  }
  return (
    <div className="tarjeta">
      {editar && <div className="acciones" style={{ marginTop: 0, marginBottom: 10 }}><button onClick={abrir}>+ Nuevo traspaso</button></div>}
      <div className="tabla-env"><table>
        <thead><tr><th>N°</th><th>Enviado</th><th>De → a</th><th>Productos</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          {lista.length === 0 && <tr><td colSpan={6} className="ayuda">Todavía no hay traspasos.</td></tr>}
          {lista.map((t) => (
            <tr key={t.id} className={t.estado === 'anulado' ? 'anulado' : ''}>
              <td>{t.numero}</td><td>{fechaHora(t.enviado_en)}</td><td>{nombreSucursal(t.origen_id)} → <strong>{nombreSucursal(t.destino_id)}</strong></td>
              <td>{t.traspaso_items.map((i, k) => <div key={k}>{Number(i.cantidad)} × {i.productos?.nombre}{i.series.length > 0 && <span className="ayuda"> ({i.series.join(', ')})</span>}</div>)}{t.nota && <div className="ayuda">{t.nota}</div>}</td>
              <td>{t.estado === 'enviado' ? <span className="chip amarillo">En camino</span> : t.estado === 'recibido' ? <><span className="chip verde">Recibido</span><div className="ayuda">{fechaHora(t.recibido_en)}</div></> : <><span className="chip">Anulado</span><div className="ayuda">{t.motivo_anulacion}</div></>}</td>
              <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                {t.estado === 'enviado' && editar && (esSocio || t.destino_id === perfil?.sucursal_id) && <button className="chico" onClick={() => recibir(t)}>Recibir</button>}{' '}
                {t.estado === 'enviado' && esSocio && <button className="sec chico" onClick={() => setAnular(t)}>Anular</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <p className="ayuda">Al enviar, el stock sale de la sucursal de origen; entra a la de destino cuando ella marca "Recibir".</p>
      {nuevo && (
        <Modal titulo="Nuevo traspaso" onCerrar={() => setNuevo(null)}>
          <form onSubmit={enviar}>
            {error && <div className="aviso error">{error}</div>}
            <div className="campos">
              <div className="campo"><label>Sale de *</label>
                <select value={nuevo.origen} disabled={!esSocio} onChange={(e) => setNuevo({ ...nuevo, origen: e.target.value, items: [{ producto_id: '', cantidad: '1', series: [] }] })}>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>
              <div className="campo"><label>Va a *</label>
                <select required value={nuevo.destino} onChange={(e) => setNuevo({ ...nuevo, destino: e.target.value })}><option value="">Elegir…</option>{sucursales.filter((s) => s.id !== nuevo.origen).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>
            </div>
            <table style={{ margin: '8px 0' }}><thead><tr><th>Producto</th><th className="num">Hay</th><th className="num">Envía</th><th></th></tr></thead>
              <tbody>{nuevo.items.map((it, i) => {
                const pr = prods.find((x) => x.id === it.producto_id)
                return (
                  <tr key={i}>
                    <td><select required value={it.producto_id} onChange={(e) => elegirProd(i, e.target.value)}><option value="">Elegir…</option>{prods.map((x) => <option key={x.id} value={x.id}>{x.codigo} · {x.nombre}</option>)}</select>
                      {pr?.lleva_serie && <div style={{ marginTop: 4 }}>{(disp[pr.id] ?? []).length === 0 ? <span className="ayuda">No hay series en esta sucursal.</span> : (disp[pr.id] ?? []).map((x) => (
                        <label key={x} style={{ fontWeight: 400, display: 'inline-block', marginRight: 10 }}><input type="checkbox" style={{ width: 'auto', marginRight: 4 }} checked={it.series.includes(x)} onChange={(e) => setItem(i, { series: e.target.checked ? [...it.series, x] : it.series.filter((y) => y !== x) })} />{x}</label>))}</div>}</td>
                    <td className="num">{it.producto_id ? hay(it.producto_id) : ''}</td>
                    <td className="num">{pr?.lleva_serie ? it.series.length : <input type="number" min="0.01" step="any" required style={{ width: 80 }} value={it.cantidad} onChange={(e) => setItem(i, { cantidad: e.target.value })} />}</td>
                    <td>{nuevo.items.length > 1 && <button type="button" className="sec chico" onClick={() => setNuevo({ ...nuevo, items: nuevo.items.filter((_, j) => j !== i) })}>Quitar</button>}</td>
                  </tr>)
              })}</tbody>
              <tfoot><tr><td colSpan={4}><button type="button" className="sec chico" onClick={() => setNuevo({ ...nuevo, items: [...nuevo.items, { producto_id: '', cantidad: '1', series: [] }] })}>+ Otro producto</button></td></tr></tfoot>
            </table>
            <div className="campo"><label>Nota</label><input value={nuevo.nota} onChange={(e) => setNuevo({ ...nuevo, nota: e.target.value })} placeholder="Ej: lo lleva Carlos en la tarde" /></div>
            <div className="acciones"><button>Enviar traspaso</button><button type="button" className="sec" onClick={() => setNuevo(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {anular && <ModalMotivo titulo={`Anular traspaso N° ${anular.numero}`} onConfirmar={confirmarAnular} onCerrar={() => setAnular(null)} />}
    </div>
  )
}

interface Aj { id: string; numero: number; sucursal_id: string; cantidad: number; motivo: string; es_inicial: boolean; series: string[]; estado: string; creado: string; solicitado_por: string | null; aprobado_por: string | null; motivo_rechazo: string | null; productos: { codigo: string; nombre: string; costo: number } | null }

export function Ajustes({ onMsg }: { onMsg: (m: Msg) => void }) {
  const { esSocio, nombreSucursal } = useAuth()
  const [lista, setLista] = useState<Aj[]>([])
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [rechazar, setRechazar] = useState<Aj | null>(null)
  const cargar = useCallback(async () => {
    const { data } = await supabase.from('ajustes_inventario').select('*, productos(codigo, nombre, costo)').order('numero', { ascending: false }).limit(200)
    const l = (data as unknown as Aj[]) ?? []; setLista(l)
    const ids = [...new Set(l.flatMap((x) => [x.solicitado_por, x.aprobado_por]).filter(Boolean))] as string[]
    if (ids.length) { const { data: us } = await supabase.from('profiles').select('id, nombre').in('id', ids); setNombres(Object.fromEntries((us ?? []).map((u) => [u.id, u.nombre]))) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  async function aprobar(a: Aj) {
    const { error } = await supabase.rpc('resolver_ajuste', { p_ajuste: a.id, p_aprobar: true })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    onMsg({ t: 'ok', m: `Ajuste N° ${a.numero} aprobado y aplicado al stock.` }); cargar()
  }
  async function confirmarRechazo(motivo: string) {
    const { error } = await supabase.rpc('resolver_ajuste', { p_ajuste: rechazar!.id, p_aprobar: false, p_motivo: motivo })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setRechazar(null); onMsg({ t: 'ok', m: 'Ajuste rechazado.' }); cargar()
  }
  return (
    <div className="tarjeta">
      <p className="ayuda" style={{ marginTop: 0 }}>Para pedir un ajuste, ve a la pestaña Stock y usa el botón "Ajuste" del producto. Los que pide alguien que no es socio esperan aquí la aprobación.</p>
      <div className="tabla-env"><table>
        <thead><tr><th>N°</th><th>Fecha</th><th>Sucursal</th><th>Producto</th><th className="num">Cantidad</th><th className="num">Valor</th><th>Motivo</th><th>Pidió / resolvió</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          {lista.length === 0 && <tr><td colSpan={10} className="ayuda">Todavía no hay ajustes.</td></tr>}
          {lista.map((a) => (
            <tr key={a.id} className={a.estado === 'rechazado' ? 'anulado' : ''}>
              <td>{a.numero}</td><td>{fechaHora(a.creado)}</td><td>{nombreSucursal(a.sucursal_id)}</td><td>{a.productos?.nombre}{a.series.length > 0 && <div className="ayuda">{a.series.join(', ')}</div>}</td>
              <td className="num" style={{ fontWeight: 700, color: Number(a.cantidad) < 0 ? 'var(--rojo)' : 'var(--verde)' }}>{Number(a.cantidad) > 0 ? '+' : ''}{Number(a.cantidad)}</td>
              <td className="num">{(Number(a.cantidad) * Number(a.productos?.costo ?? 0)).toLocaleString('es-BO', { minimumFractionDigits: 2 })}</td>
              <td>{a.es_inicial && <span className="chip">Stock inicial</span>} {a.motivo}{a.motivo_rechazo && <div className="ayuda">Rechazado: {a.motivo_rechazo}</div>}</td>
              <td className="ayuda">{a.solicitado_por ? nombres[a.solicitado_por] : ''}{a.aprobado_por ? ` / ${nombres[a.aprobado_por] ?? ''}` : ''}</td>
              <td><span className={'chip ' + (a.estado === 'aprobado' ? 'verde' : a.estado === 'por_aprobar' ? 'amarillo' : '')}>{a.estado === 'por_aprobar' ? 'Por aprobar' : a.estado === 'aprobado' ? 'Aplicado' : 'Rechazado'}</span></td>
              <td style={{ whiteSpace: 'nowrap' }}>{esSocio && a.estado === 'por_aprobar' && <><button className="chico" onClick={() => aprobar(a)}>Aprobar</button> <button className="sec chico" onClick={() => setRechazar(a)}>Rechazar</button></>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {rechazar && <ModalMotivo titulo={`Rechazar ajuste N° ${rechazar.numero}`} onConfirmar={confirmarRechazo} onCerrar={() => setRechazar(null)} />}
    </div>
  )
}

interface Ser { id: string; nro_serie: string; estado: string; sucursal_id: string | null; orden_id: string | null; origen: string | null; fecha_entrada: string; fecha_salida: string | null; productos: { nombre: string } | null; ordenes: { numero: number } | null }
const EST_SER: Record<string, [string, string]> = { en_stock: ['En stock', 'verde'], en_traspaso: ['En traspaso', 'amarillo'], salio: ['Salió', ''], baja: ['Dado de baja', 'rojo'] }

export function Series() {
  const { nombreSucursal } = useAuth()
  const [q, setQ] = useState('')
  const [est, setEst] = useState('en_stock')
  const [lista, setLista] = useState<Ser[] | null>(null)
  useEffect(() => {
    let x = supabase.from('inventario_series').select('*, productos(nombre), ordenes(numero)').order('fecha_entrada', { ascending: false }).limit(300)
    if (est) x = x.eq('estado', est)
    if (q.trim()) x = x.ilike('nro_serie', `%${q.trim()}%`)
    x.then(({ data }) => setLista((data as unknown as Ser[]) ?? []))
  }, [q, est])
  return (
    <div className="tarjeta">
      <div className="acciones" style={{ marginTop: 0, marginBottom: 10 }}>
        <input placeholder="Buscar número de serie" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 240 }} />
        <select value={est} onChange={(e) => setEst(e.target.value)} style={{ width: 'auto' }}><option value="">Todos</option><option value="en_stock">En stock</option><option value="en_traspaso">En traspaso</option><option value="salio">Salieron</option><option value="baja">Dados de baja</option></select>
      </div>
      {!lista ? <div className="cargando">Cargando…</div> : (
        <div className="tabla-env"><table>
          <thead><tr><th>N° de serie</th><th>Producto</th><th>Sucursal</th><th>Estado</th><th>Entró</th><th>Salió</th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={6} className="ayuda">No hay unidades con esos datos.</td></tr>}
            {lista.map((s) => (
              <tr key={s.id}><td><strong>{s.nro_serie}</strong></td><td>{s.productos?.nombre}</td><td>{nombreSucursal(s.sucursal_id)}</td>
                <td><span className={'chip ' + EST_SER[s.estado][1]}>{EST_SER[s.estado][0]}</span>{s.orden_id && <> <Link to={`/ordenes/${s.orden_id}`}>orden N° {s.ordenes?.numero}</Link></>}</td>
                <td>{fechaHora(s.fecha_entrada)}<div className="ayuda">{s.origen}</div></td><td>{s.fecha_salida ? fechaHora(s.fecha_salida) : '—'}</td></tr>
            ))}
          </tbody>
        </table></div>
      )}
      <p className="ayuda">Cada cilindro o equipo con número de serie se sigue desde que entra (compra, ajuste o stock inicial) hasta que sale en una orden.</p>
    </div>
  )
}

/** Importar el catálogo de productos (y el stock inicial) desde Excel */
export function ImportarProductos({ onCerrar, onListo }: { onCerrar: () => void; onListo: (m: Msg) => void }) {
  const { sucursales } = useAuth()
  const [filas, setFilas] = useState<Record<string, unknown>[]>([])
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [res, setRes] = useState<{ nuevos: number; actualizados: number; stocks: number; avisos: string[] } | null>(null)
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

  async function leer(f: File | undefined) {
    setError(''); setRes(null); if (!f) return
    try {
      // límite de tamaño: protege contra archivos dañados o maliciosos (la librería de Excel tiene fallas conocidas con ellos)
      if (f.size > 5 * 1024 * 1024) throw new Error('El archivo pesa más de 5 MB. Guarda solo la hoja con los datos y vuelve a intentarlo.')
      XLSX = await import('xlsx')
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false })
      const hoja = wb.Sheets[wb.SheetNames.find((n) => norm(n).includes('producto')) ?? wb.SheetNames[0]]
      const datos = XLSX.utils.sheet_to_json<Record<string, unknown>>(hoja, { defval: '' })
      const mapa = (fila: Record<string, unknown>) => {
        const get = (nom: string) => { const k = Object.keys(fila).find((x) => norm(x) === norm(nom)); return k ? String(fila[k] ?? '').trim() : '' }
        const stock: Record<string, { cantidad: string; minimo: string }> = {}
        sucursales.forEach((s) => { stock[s.nombre] = { cantidad: get(`Stock ${s.nombre}`), minimo: get(`Mínimo ${s.nombre}`) } })
        const serie = norm(get('Lleva serie'))
        return { codigo: get('Código'), nombre: get('Nombre'), categoria: get('Categoría'), costo: get('Costo'), precio: get('Precio'),
          lleva_serie: serie ? ['si', 's', 'x', '1', 'true'].includes(serie) : null, stock }
      }
      const l = datos.map(mapa).filter((x) => x.codigo || x.nombre)
      if (!l.length) throw new Error('No encontré productos. Revisa que la primera fila tenga los títulos de la plantilla.')
      setFilas(l)
    } catch (e) { setError(mensajeError(e)) }
  }
  async function importar() {
    setOcupado(true); setError('')
    const { data, error } = await supabase.rpc('importar_productos', { p: filas })
    setOcupado(false)
    if (error) return setError(mensajeError(error))
    setRes(data as NonNullable<typeof res>)
  }
  return (
    <Modal titulo="Importar productos desde Excel" onCerrar={onCerrar}>
      {error && <div className="aviso error">{error}</div>}
      {!res ? <>
        <p style={{ marginTop: 0 }}>Columnas: Código, Nombre, Categoría, Costo, Precio, Lleva serie (Sí/No) y, por cada sucursal, "Stock {'<sucursal>'}" y "Mínimo {'<sucursal>'}". Si el código ya existe, se actualizan sus datos.</p>
        <p className="ayuda">El stock inicial se carga solo en productos que todavía no tienen movimientos en esa sucursal. Los productos con número de serie cargan su stock con un ajuste (indicando las series).</p>
        <div className="acciones" style={{ marginTop: 0 }}><a className="boton sec" href="/plantilla_productos_gasbol.xlsx" download>Descargar plantilla</a></div>
        <div className="campo"><label>Archivo Excel</label><input type="file" accept=".xlsx,.xls,.xlsm,.csv" onChange={(e) => leer(e.target.files?.[0])} /></div>
        {filas.length > 0 && <p><strong>{filas.length}</strong> producto(s) listos para importar.</p>}
        <div className="acciones"><button disabled={!filas.length || ocupado} onClick={importar}>{ocupado ? 'Importando…' : 'Importar'}</button><button className="sec" onClick={onCerrar}>Cancelar</button></div>
      </> : <>
        <p>Listo: <strong>{res.nuevos}</strong> producto(s) nuevos, <strong>{res.actualizados}</strong> actualizados y <strong>{res.stocks}</strong> stock(s) iniciales cargados.</p>
        {res.avisos.length > 0 && <><p style={{ fontWeight: 700 }}>Revisar:</p><ul style={{ paddingLeft: 18 }}>{res.avisos.map((a) => <li key={a} className="ayuda">{a}</li>)}</ul></>}
        <div className="acciones"><button onClick={() => onListo({ t: 'ok', m: `Importación lista: ${res.nuevos} nuevos, ${res.actualizados} actualizados.` })}>Cerrar</button></div>
      </>}
    </Modal>
  )
}
