import { useState } from 'react'
import { bs } from '../lib/formato'
import type { ProductoOrden } from '../types'
import AgregarRepuesto from './AgregarRepuesto'

export interface LineaProductoEd { p: ProductoOrden; cantidad: number; precio: number; serie: string }

/** Productos que se le venden al cliente (antes de guardar): agregar varios, cambiar precio o cantidad, quitar */
export default function ProductosEditables({ sucursalId, lineas, cambiar, titulo = 'Agregar producto' }: {
  sucursalId: string
  lineas: LineaProductoEd[]
  cambiar: (l: LineaProductoEd[]) => void
  titulo?: string
}) {
  const [ed, setEd] = useState<{ i: number; precio: string; cantidad: string } | null>(null)
  const total = lineas.reduce((a, l) => a + l.cantidad * l.precio, 0)

  function guardarEd() {
    if (!ed) return
    const precio = Number(ed.precio), cantidad = Number(ed.cantidad)
    if (!(precio >= 0) || ed.precio === '') return
    if (!(cantidad > 0)) return
    cambiar(lineas.map((l, j) => (j === ed.i ? { ...l, precio, cantidad: l.serie ? 1 : cantidad } : l)))
    setEd(null)
  }

  return (
    <>
      {lineas.length > 0 && (
        <div className="tabla-env" style={{ marginBottom: 10 }}><table>
          <thead><tr><th>Producto</th><th className="num">Cantidad</th><th className="num">Precio unit.</th><th className="num">Total</th><th></th></tr></thead>
          <tbody>
            {lineas.map((l, i) => ed?.i === i ? (
              <tr key={`ed-${i}`} className="fila-editando">
                <td>{l.p.nombre} {l.serie && <span className="ayuda">N° {l.serie}</span>}</td>
                <td className="num"><input type="number" min="0.01" step="any" className="num-corto" disabled={!!l.serie} value={ed.cantidad} onChange={(e) => setEd({ ...ed, cantidad: e.target.value })} aria-label="Cantidad" /></td>
                <td className="num"><input type="number" min="0" step="0.01" className="num-medio" autoFocus value={ed.precio} onChange={(e) => setEd({ ...ed, precio: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); guardarEd() } if (e.key === 'Escape') setEd(null) }} aria-label="Precio unitario" /></td>
                <td className="num">{bs((Number(ed.cantidad) || 0) * (Number(ed.precio) || 0))}</td>
                <td><div className="botones-fila sin-salto">
                  <button type="button" className="chico" onClick={guardarEd}>Guardar</button>
                  <button type="button" className="sec chico" onClick={() => setEd(null)}>Cancelar</button>
                </div></td>
              </tr>
            ) : (
              <tr key={i}>
                <td>{l.p.nombre} {l.serie && <span className="ayuda">N° {l.serie}</span>}</td>
                <td className="num">{l.cantidad}</td><td className="num">{bs(l.precio)}</td><td className="num">{bs(l.cantidad * l.precio)}</td>
                <td><div className="botones-fila sin-salto">
                  <button type="button" className="sec chico" onClick={() => setEd({ i, precio: String(l.precio), cantidad: String(l.cantidad) })}>Precio</button>
                  <button type="button" className="sec chico" onClick={() => { setEd(null); cambiar(lineas.filter((_, j) => j !== i)) }}>Quitar</button>
                </div></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}><strong>Total productos</strong></td><td className="num"><strong>{bs(total)}</strong></td><td></td></tr></tfoot>
        </table></div>
      )}
      {lineas.length > 0 && <p className="ayuda" style={{ marginTop: 0 }}>Con "Precio" cambias el precio o la cantidad de un producto ya agregado.</p>}
      <div>
        <AgregarRepuesto sucursalId={sucursalId} conPrecio titulo={lineas.length ? 'Agregar otro producto' : titulo}
          onAgregar={async (p, cantidad, serie, precio) => cambiar([...lineas, { p, cantidad, precio, serie }])} />
      </div>
    </>
  )
}
