import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { bs, mensajeError } from '../lib/formato'
import type { ProductoOrden } from '../types'

/** Buscar un producto del inventario y anotarlo (cantidad y, si corresponde, número de serie) */
export default function AgregarRepuesto({ sucursalId, onAgregar, verPrecio = true, conPrecio = false, titulo = 'Agregar repuesto o producto' }: {
  sucursalId: string
  onAgregar: (p: ProductoOrden, cantidad: number, serie: string, precio: number) => Promise<void>
  verPrecio?: boolean
  /** pide el precio de venta (productos que se le venden al cliente) */
  conPrecio?: boolean
  titulo?: string
}) {
  const [productos, setProductos] = useState<ProductoOrden[]>([])
  const [texto, setTexto] = useState('')
  const [elegido, setElegido] = useState<ProductoOrden | null>(null)
  const [cantidad, setCantidad] = useState('1')
  const [serie, setSerie] = useState('')
  const [series, setSeries] = useState<string[]>([])
  const [precio, setPrecio] = useState('')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    if (!sucursalId) return
    supabase.rpc('productos_para_orden', { p_sucursal: sucursalId }).then(({ data }) => setProductos((data as ProductoOrden[]) ?? []))
  }, [sucursalId])

  useEffect(() => {
    setSeries([])
    if (!elegido?.lleva_serie) return
    setCantidad('1')
    supabase.rpc('series_disponibles', { p_producto: elegido.id, p_sucursal: sucursalId }).then(({ data }) => setSeries((data as string[]) ?? []))
  }, [elegido, sucursalId])

  const opciones = useMemo(() => {
    const q = texto.trim().toLowerCase()
    if (!q) return []
    return productos.filter((p) => p.nombre.toLowerCase().includes(q) || p.codigo.toLowerCase().includes(q)).slice(0, 8)
  }, [productos, texto])

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (!elegido) return
    setError(''); setGuardando(true)
    try {
      await onAgregar(elegido, Number(cantidad), serie, Number(precio))
      setElegido(null); setTexto(''); setCantidad('1'); setSerie(''); setPrecio('')
      const { data } = await supabase.rpc('productos_para_orden', { p_sucursal: sucursalId })
      setProductos((data as ProductoOrden[]) ?? [])
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={enviar} className="tarjeta" style={{ padding: 12, background: '#fcfcfc' }}>
      {!elegido ? (
        <div className="campo" style={{ position: 'relative' }}>
          <label>{titulo}</label>
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribe el nombre o el código…" />
          {opciones.length > 0 && (
            <div className="tabla-env" style={{ position: 'absolute', left: 0, right: 0, zIndex: 5, marginTop: 2 }}>
              <table><tbody>
                {opciones.map((p) => (
                  <tr key={p.id} className="clic" onClick={() => { setElegido(p); setPrecio(String(p.precio ?? 0)) }}>
                    <td><strong>{p.nombre}</strong> <span className="ayuda">{p.codigo}</span></td>
                    {verPrecio && p.precio !== null && <td className="num">{bs(p.precio)}</td>}
                    <td className="num"><span className={'chip ' + (p.stock <= 0 ? 'rojo' : '')}>stock {Number(p.stock)}</span></td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          )}
          {texto && opciones.length === 0 && <div className="ayuda">No hay productos con ese nombre o código.</div>}
        </div>
      ) : (
        <>
          <div className="titulo-agregar">{titulo}</div>
          <div className={'fila-producto' + (conPrecio ? ' con-precio' : '')}>
            <div className="campo desc"><label>Producto</label>
              <div className="desc-producto" title={elegido.nombre}>
                <strong>{elegido.nombre}</strong>
                <span className="ayuda">{elegido.codigo} · stock {Number(elegido.stock)}</span>
              </div>
            </div>
            <div className="campo cant"><label>Cantidad</label><input type="number" min="0.01" step="any" required disabled={elegido.lleva_serie} value={cantidad} onChange={(e) => setCantidad(e.target.value)} aria-label="Cantidad" /></div>
            {conPrecio && <div className="campo precio"><label>Precio unit. (Bs)</label><input type="number" step="0.01" min="0" required value={precio} onChange={(e) => setPrecio(e.target.value)} /></div>}
            <div className="botones-producto">
              <button disabled={guardando}>{guardando ? 'Guardando…' : 'Agregar'}</button>
              <button type="button" className="sec chico" onClick={() => setElegido(null)}>Cambiar</button>
            </div>
          </div>
          {elegido.lleva_serie && (
            <div className="campo" style={{ marginTop: 8, maxWidth: 420 }}><label>N° de serie *</label><input required list="series-disp" value={serie} onChange={(e) => setSerie(e.target.value)} />
              <datalist id="series-disp">{series.map((x) => <option key={x} value={x} />)}</datalist>
              <div className="ayuda">{series.length ? `En esta sucursal: ${series.join(', ')}` : 'No hay series registradas en esta sucursal.'}</div></div>
          )}
          {Number(elegido.stock) - Number(cantidad) < 0 && <p className="ayuda" style={{ color: 'var(--amarillo)' }}>Ojo: el stock quedará en negativo. Avisa al socio para revisar el inventario.</p>}
          {error && <p className="aviso error" style={{ marginTop: 8 }}>{error}</p>}
        </>
      )}
    </form>
  )
}
