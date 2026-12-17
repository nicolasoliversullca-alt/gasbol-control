import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, mensajeError } from '../../lib/formato'
import type { Producto, Stock } from '../../types'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import { Movimientos, Traspasos, Ajustes, Series, ImportarProductos, PedirAjuste } from './Partes'
import Conteo from './Conteo'

type Pestana = 'stock' | 'mov' | 'traspasos' | 'ajustes' | 'conteo' | 'series'
type Msg = { t: 'ok' | 'error'; m: string } | null
export interface ResumenInv { sucursal_id: string; sucursal: string; valorizado: number; bajo_minimo: number; negativos: number; traspasos_por_recibir: number; ajustes_por_aprobar: number; ultimo_conteo: string | null; faltante_ultimo: number | null }

type FormProd = { id?: string; codigo: string; nombre: string; categoria: string; costo: string; precio: string; lleva_serie: boolean; activo: boolean }
const vacio: FormProd = { codigo: '', nombre: '', categoria: '', costo: '0', precio: '0', lleva_serie: false, activo: true }

export default function Inventario() {
  const { esSocio, puede } = useAuth()
  const [params, setParams] = useSearchParams()
  const p = (params.get('p') as Pestana) || 'stock'
  const [msg, setMsg] = useState<Msg>(null)
  const [res, setRes] = useState<ResumenInv[]>([])
  const [version, setVersion] = useState(0)
  const ir = (x: Pestana) => { setMsg(null); setParams({ p: x }) }
  const avisar = (m: Msg) => { setMsg(m); window.scrollTo(0, 0); setVersion((v) => v + 1) }
  useEffect(() => { supabase.rpc('resumen_inventario').then(({ data }) => setRes((data as ResumenInv[]) ?? [])) }, [version])
  const tot = (k: keyof ResumenInv) => res.reduce((a, x) => a + Number(x[k] ?? 0), 0)

  return (
    <>
      <div className="encabezado"><div><h1>Inventario</h1><p>El stock cambia solo con órdenes, ventas, compras, traspasos, ajustes aprobados y el conteo mensual</p></div></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="grilla" style={{ marginBottom: 16 }}>
        {res.map((r) => (
          <div key={r.sucursal_id} className="indicador"><div className="etq">Inventario valorizado · {r.sucursal}</div><div className="valor">{bs(r.valorizado)}</div>
            <div className="ayuda">{r.ultimo_conteo ? `Último conteo ${r.ultimo_conteo.slice(5, 7)}/${r.ultimo_conteo.slice(0, 4)}: faltante ${bs(r.faltante_ultimo ?? 0)}` : 'Sin conteo cerrado todavía'}</div></div>
        ))}
        <div className="indicador"><div className="etq">Bajo el stock mínimo</div><div className="valor" style={{ color: tot('bajo_minimo') ? 'var(--rojo)' : undefined }}>{tot('bajo_minimo')}</div>
          {tot('negativos') > 0 && <div className="ayuda" style={{ color: 'var(--rojo)' }}>{tot('negativos')} con stock negativo (revisar)</div>}</div>
        <div className="indicador"><div className="etq">Pendientes</div><div className="valor" style={{ fontSize: '1.1rem', lineHeight: 1.6 }}>{tot('traspasos_por_recibir')} traspaso(s) por recibir<br />{tot('ajustes_por_aprobar')} ajuste(s) por aprobar</div></div>
      </div>
      <div className="pestanas">
        {([['stock', 'Stock'], ['mov', 'Movimientos'], ['traspasos', `Traspasos${tot('traspasos_por_recibir') ? ` (${tot('traspasos_por_recibir')})` : ''}`],
          ['ajustes', `Ajustes${tot('ajustes_por_aprobar') ? ` (${tot('ajustes_por_aprobar')})` : ''}`], ['conteo', 'Conteo mensual'], ['series', 'Cilindros y equipos']] as [Pestana, string][]).map(([k, t]) =>
          <button key={k} className={p === k ? 'activa' : ''} onClick={() => ir(k)}>{t}</button>)}
      </div>
      {p === 'stock' && <StockTab onMsg={avisar} version={version} />}
      {p === 'mov' && <Movimientos />}
      {p === 'traspasos' && <Traspasos onMsg={avisar} />}
      {p === 'ajustes' && <Ajustes onMsg={avisar} />}
      {p === 'conteo' && <Conteo onMsg={avisar} />}
      {p === 'series' && <Series />}
      {!puede('inventario', 'editar') && !esSocio && <p className="ayuda">Tienes acceso solo para ver el inventario.</p>}
    </>
  )
}

function StockTab({ onMsg, version }: { onMsg: (m: Msg) => void; version: number }) {
  const { esSocio, perfil, sucursales, puede } = useAuth()
  const editar = puede('inventario', 'editar')
  const [productos, setProductos] = useState<Producto[]>([])
  const [stock, setStock] = useState<Stock[]>([])
  const [texto, setTexto] = useState('')
  const [soloBajos, setSoloBajos] = useState(false)
  const [form, setForm] = useState<FormProd | null>(null)
  const [ajuste, setAjuste] = useState<{ producto: Producto; sucursal: string } | null>(null)
  const [importar, setImportar] = useState(false)
  const [cargando, setCargando] = useState(true)
  const sucVisibles = esSocio ? sucursales : sucursales.filter((s) => s.id === perfil?.sucursal_id)

  const cargar = useCallback(async () => {
    const [{ data: p }, { data: s }] = await Promise.all([supabase.from('productos').select('*').order('nombre'), supabase.from('stock').select('*')])
    setProductos((p as Producto[]) ?? []); setStock((s as Stock[]) ?? []); setCargando(false)
  }, [])
  useEffect(() => { cargar() }, [cargar, version])

  const st = (prod: string, suc: string) => stock.find((x) => x.producto_id === prod && x.sucursal_id === suc)
  const bajo = (prod: Producto) => sucVisibles.some((s) => { const x = st(prod.id, s.id); return x && ((Number(x.minimo) > 0 && Number(x.cantidad) < Number(x.minimo)) || Number(x.cantidad) < 0) })
  const lista = useMemo(() => {
    const q = texto.trim().toLowerCase()
    return productos.filter((p) => (!q || p.nombre.toLowerCase().includes(q) || p.codigo.toLowerCase().includes(q) || (p.categoria ?? '').toLowerCase().includes(q)) && (!soloBajos || bajo(p)))
  }, [productos, texto, soloBajos, stock]) // eslint-disable-line react-hooks/exhaustive-deps

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const f = form!
    const datos = { codigo: f.codigo.trim().toUpperCase(), nombre: f.nombre.trim(), categoria: f.categoria.trim() || null, costo: Number(f.costo) || 0, precio: Number(f.precio) || 0, lleva_serie: f.lleva_serie, activo: f.activo }
    const { error } = f.id ? await supabase.from('productos').update(datos).eq('id', f.id) : await supabase.from('productos').insert(datos)
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setForm(null); onMsg({ t: 'ok', m: 'Producto guardado. Para cargar su stock inicial usa "Ajuste".' })
  }
  async function cambiarMinimo(s: Stock, valor: string) {
    const n = Number(valor)
    if (Number.isNaN(n) || n === Number(s.minimo)) return
    const { error } = await supabase.from('stock').update({ minimo: n }).eq('id', s.id)
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setStock((prev) => prev.map((x) => (x.id === s.id ? { ...x, minimo: n } : x)))
  }

  return (
    <>
      <div className="tarjeta buscador" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar por código, nombre o categoría…" style={{ textTransform: 'none', flex: '1 1 240px' }} />
        <label style={{ fontWeight: 400, margin: 0, whiteSpace: 'nowrap' }}><input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={soloBajos} onChange={(e) => setSoloBajos(e.target.checked)} />Solo bajo el mínimo</label>
        {esSocio && <button className="sec" onClick={() => setImportar(true)}>Importar Excel</button>}
        {esSocio && <button onClick={() => setForm({ ...vacio })}>+ Nuevo producto</button>}
      </div>
      <div className="tabla-env">
        <table>
          <thead><tr>
            <th>Código</th><th>Producto</th><th>Categoría</th>{esSocio && <th className="num">Costo</th>}<th className="num">Precio</th>
            {sucVisibles.map((s) => <th key={s.id} className="num">{s.nombre}<br /><span style={{ fontWeight: 400 }}>stock / mínimo</span></th>)}
            <th></th>
          </tr></thead>
          <tbody>
            {cargando ? <tr><td colSpan={9} className="vacio">Cargando…</td></tr>
              : lista.length === 0 ? <tr><td colSpan={9} className="vacio">No hay productos aquí.</td></tr>
              : lista.map((p) => (
                <tr key={p.id} className={p.activo ? '' : 'anulado'}>
                  <td>{p.codigo}</td>
                  <td>{p.nombre} {p.lleva_serie && <span className="chip">con serie</span>}</td>
                  <td>{p.categoria ?? '—'}</td>
                  {esSocio && <td className="num">{bs(p.costo)}</td>}
                  <td className="num">{bs(p.precio)}</td>
                  {sucVisibles.map((s) => {
                    const x = st(p.id, s.id)
                    if (!x) return <td key={s.id} className="num">—</td>
                    const b = (Number(x.minimo) > 0 && Number(x.cantidad) < Number(x.minimo)) || Number(x.cantidad) < 0
                    return (
                      <td key={s.id} className="num" style={{ whiteSpace: 'nowrap' }}>
                        <strong style={{ color: b ? 'var(--rojo)' : undefined }}>{Number(x.cantidad)}</strong>{' / '}
                        {esSocio ? <input type="number" step="1" min="0" defaultValue={x.minimo} style={{ width: 56 }} onBlur={(e) => cambiarMinimo(x, e.target.value)} aria-label={`Mínimo ${s.nombre}`} /> : Number(x.minimo)}
                        {editar && <button className="sec chico" style={{ marginLeft: 6 }} onClick={() => setAjuste({ producto: p, sucursal: s.id })}>Ajuste</button>}
                      </td>
                    )
                  })}
                  <td>{esSocio && <button className="sec chico" onClick={() => setForm({ id: p.id, codigo: p.codigo, nombre: p.nombre, categoria: p.categoria ?? '', costo: String(p.costo), precio: String(p.precio), lleva_serie: p.lleva_serie, activo: p.activo })}>Editar</button>}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="ayuda">La cantidad ya no se cambia a mano: para corregirla usa "Ajuste" (si lo pide alguien que no es socio, lo aprueba un socio). El stock mínimo lo define el socio.</p>

      {form && (
        <Modal titulo={form.id ? 'Editar producto' : 'Nuevo producto'} onCerrar={() => setForm(null)}>
          <form onSubmit={guardar}>
            <div className="campos">
              <div className="campo"><label>Código *</label><input required value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value })} /></div>
              <div className="campo"><label>Nombre *</label><input required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></div>
              <div className="campo"><label>Categoría</label><input value={form.categoria} onChange={(e) => setForm({ ...form, categoria: e.target.value })} placeholder="Repuesto, Cilindro, Kit…" /></div>
              <div className="campo"><label>Costo de compra (Bs)</label><input type="number" step="0.01" min="0" value={form.costo} onChange={(e) => setForm({ ...form, costo: e.target.value })} /></div>
              <div className="campo"><label>Precio de venta (Bs)</label><input type="number" step="0.01" min="0" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} /></div>
              <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={form.lleva_serie} onChange={(e) => setForm({ ...form, lleva_serie: e.target.checked })} /> Lleva número de serie (cilindros, equipos)</label></div>
              {form.id && <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> Activo</label></div>}
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setForm(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {ajuste && <PedirAjuste producto={ajuste.producto} sucursalId={ajuste.sucursal} onCerrar={() => setAjuste(null)} onListo={(m) => { setAjuste(null); onMsg({ t: 'ok', m }); cargar() }} />}
      {importar && <ImportarProductos onCerrar={() => setImportar(false)} onListo={(m) => { setImportar(false); onMsg(m); cargar() }} />}
    </>
  )
}
