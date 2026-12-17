/** Orden registrada sin Internet: se muestra lo guardado en el equipo, claramente como PENDIENTE */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { listar, type Operacion } from '../../lib/offline/cola'
import { escuchar } from '../../lib/offline/red'
import { leer } from '../../lib/offline/idb'
import { sincronizar } from '../../lib/offline/sync'

const bs = (n: number) => 'Bs ' + n.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function OrdenPendiente({ opId }: { opId: string }) {
  const nav = useNavigate()
  const [op, setOp] = useState<Operacion | null | undefined>(undefined)
  useEffect(() => {
    const ver = async () => {
      const real = await leer<string>('ajustes', `orden-de-${opId}`).catch(() => undefined)
      if (real) { nav(`/ordenes/${real}`, { replace: true }); return }
      setOp((await listar()).find((o) => o.id === opId) ?? null)
    }
    void ver()
    return escuchar(() => void ver())
  }, [opId, nav])

  if (op === undefined) return <p>Cargando…</p>
  if (op === null) return <div className="tarjeta"><h2>Orden no encontrada en este equipo</h2><p><Link to="/ordenes">← Volver a órdenes</Link></p></div>

  const p = ((op.args.args as Record<string, unknown>)?.p ?? {}) as {
    tipo?: string; observaciones?: string; cliente_nombre?: string
    servicios?: { precio: number }[]; productos?: { cantidad: number; precio_unitario: number }[]; pago?: { monto: number; forma: string } | null
  }
  const totServ = (p.servicios ?? []).reduce((s, x) => s + Number(x.precio || 0), 0)
  const totProd = (p.productos ?? []).reduce((s, x) => s + Number(x.cantidad || 0) * Number(x.precio_unitario || 0), 0)
  const problema = ['rechazado', 'conflicto', 'dudosa'].includes(op.estado)
  return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/ordenes">← Órdenes de trabajo</Link></p>
      <div className="encabezado"><div><h1>{p.tipo === 'venta' ? 'Venta de mostrador' : 'Orden de trabajo'} (sin número todavía)</h1></div></div>
      <div className={'aviso ' + (problema ? 'error' : 'pendiente')}>
        {problema
          ? <><strong>El servidor no aceptó esta orden.</strong> {op.error} Revísala en el indicador de conexión.</>
          : <><strong>Guardada en este equipo, pendiente de sincronizar.</strong> Todavía no tiene número ni está confirmada.
            Cuando vuelva Internet se enviará sola y esta pantalla pasará a la orden real.</>}
      </div>
      <div className="tarjeta">
        <h2>Lo registrado</h2>
        <div className="grilla-datos">
          <div><small>Registrada en este equipo</small><strong>{new Date(op.creado).toLocaleString('es-BO')}</strong></div>
          <div><small>Servicios</small><strong>{(p.servicios ?? []).length} · {bs(totServ)}</strong></div>
          <div><small>Productos</small><strong>{(p.productos ?? []).length} · {bs(totProd)}</strong></div>
          <div><small>Adelanto / pago</small><strong>{p.pago ? `${bs(Number(p.pago.monto))} (${p.pago.forma})` : '—'}</strong></div>
        </div>
        {p.cliente_nombre && <p>Cliente: {p.cliente_nombre}</p>}
        {p.observaciones && <p>Observaciones: {p.observaciones}</p>}
        <p className="nota">Para cobrar, imprimir el recibo, cambiar el estado o registrar la factura, espera a que se confirme (necesita el número de la orden).</p>
        <div className="botones-fila"><button onClick={() => void sincronizar()}>Intentar enviar ahora</button></div>
      </div>
    </>
  )
}
