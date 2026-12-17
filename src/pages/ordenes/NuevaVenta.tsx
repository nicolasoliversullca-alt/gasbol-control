import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, mensajeError } from '../../lib/formato'
import type { Cliente, ProductoOrden } from '../../types'
import Aviso from '../../components/Aviso'
import ProductosEditables from '../../components/ProductosEditables'
import BuscarCliente, { FichaCliente } from '../../components/BuscarCliente'
import TiposOrden from '../../components/TiposOrden'
import SelectorSucursal, { useSucursalTrabajo } from '../../components/SelectorSucursal'

interface Linea { p: ProductoOrden; cantidad: number; serie: string; precio: number }

/** Venta de mostrador: sin placa; los productos descuentan stock */
export default function NuevaVenta() {
  const { puede } = useAuth()
  const verClientes = puede('vehiculos')
  const nav = useNavigate()
  const [sucursal, setSucursal] = useSucursalTrabajo()
  const [cliente, setCliente] = useState<Cliente | null>(null)
  const [nombre, setNombre] = useState('')
  const [registrando, setRegistrando] = useState(false)
  const [lineas, setLineas] = useState<Linea[]>([])
  const [obs, setObs] = useState('')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)


  const total = lineas.reduce((a, l) => a + l.cantidad * l.precio, 0)

  async function guardar(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!lineas.length) return setError('Agrega al menos un producto.')
    setGuardando(true)
    const { data, error } = await supabase.rpc('crear_orden', {
      p: {
        tipo: 'venta', sucursal_id: sucursal, cliente_id: cliente?.id ?? null,
        cliente_nombre: cliente ? null : nombre, observaciones: obs,
        productos: lineas.map((l) => ({ producto_id: l.p.id, cantidad: l.cantidad, precio_unitario: l.precio, nro_serie: l.serie || null })),
      },
    })
    setGuardando(false)
    if (error) return setError(mensajeError(error))
    nav(`/ordenes/${data}`, { replace: true })
  }

  if (!puede('ordenes', 'editar')) return <div className="tarjeta"><h2>Sin permiso</h2></div>

  return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/ordenes">← Órdenes de trabajo</Link></p>
      <div className="encabezado encabezado-tipos"><div><h1>Venta de mostrador</h1><p>Sucursal <SelectorSucursal valor={sucursal} cambiar={setSucursal} /></p></div>
        <TiposOrden actual="mostrador" />
      </div>
      <Aviso tipo="error">{error}</Aviso>
      <div className="tarjeta">
        <h2>Cliente</h2>
        {cliente ? <FichaCliente c={cliente} onCambiar={() => setCliente(null)} /> : verClientes ? <>
          <p className="ayuda" style={{ marginTop: 0 }}>Busca un cliente ya registrado o regístralo con sus datos. Si no quiere dejar datos, escribe solo un nombre abajo.</p>
          <BuscarCliente onElegir={(c) => { setCliente(c); setRegistrando(false) }} onNuevo={setRegistrando} />
          {!registrando && <div className="campo" style={{ marginTop: 12, maxWidth: 360 }}><label>Sin registrar (opcional)</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Cliente de mostrador" /></div>}
        </> : (
          <div className="campo" style={{ maxWidth: 360 }}><label>Nombre del cliente (opcional)</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Cliente de mostrador" /></div>
        )}
      </div>
      <div className="tarjeta">
        <h2>Productos</h2>
        <ProductosEditables sucursalId={sucursal} lineas={lineas} cambiar={setLineas} titulo="Agregar producto" />
      </div>
      <form className="tarjeta" onSubmit={guardar}>
        <p style={{ marginTop: 0, fontSize: '1.1rem' }}>Total de la venta: <strong>{bs(total)}</strong></p>
        <div className="campo"><label>Observaciones</label><input value={obs} onChange={(e) => setObs(e.target.value)} /></div>
        <div className="acciones"><button disabled={guardando}>{guardando ? 'Guardando…' : 'Registrar venta'}</button></div>
        <p className="ayuda">Después de registrarla, cobras desde la misma venta.</p>
      </form>
    </>
  )
}
