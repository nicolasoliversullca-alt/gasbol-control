import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import TiposOrden from '../../components/TiposOrden'
import Icono from '../../components/Icono'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, hoyISO, mensajeError } from '../../lib/formato'
import type { Cilindro, Perfil, PrecioPrograma, ProductoOrden, Servicio, Vehiculo } from '../../types'
import Aviso from '../../components/Aviso'
import ProductosEditables from '../../components/ProductosEditables'
import BuscarVehiculo from '../../components/BuscarVehiculo'
import ElegirCuenta from '../../components/ElegirCuenta'
import CilindrosResumen from '../../components/CilindrosResumen'
import SelectorSucursal, { useSucursalTrabajo } from '../../components/SelectorSucursal'

interface LineaProducto { p: ProductoOrden; cantidad: number; precio: number; serie: string }

export default function NuevaOrden() {
  const { puede } = useAuth()
  const puedeCobrar = puede('caja', 'editar')
  const [params] = useSearchParams()
  const nav = useNavigate()
  const [sucursal, setSucursal] = useSucursalTrabajo()
  const [veh, setVeh] = useState<Vehiculo | null>(null)
  const [servicios, setServicios] = useState<Servicio[]>([])
  const [preciosProg, setPreciosProg] = useState<PrecioPrograma[]>([])
  const [personal, setPersonal] = useState<Perfil[]>([])
  const tipo = params.get('tipo') === 'programa' ? 'programa' : params.get('tipo') === 'particular' ? 'particular' : null
  const esPrograma = tipo === 'programa'
  const [elegidos, setElegidos] = useState<Record<string, string>>({}) // servicio_id → precio
  const [cils, setCils] = useState<string[]>([])
  const [productos, setProductos] = useState<LineaProducto[]>([])
  const [f, setF] = useState({ tecnico_id: '', ayudante_id: '', observaciones: '' })
  const [pago, setPago] = useState({ activo: false, monto: '', forma: 'efectivo', cuenta_id: '' })
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    supabase.from('servicios').select('*').eq('activo', true).order('orden').then(({ data }) => setServicios((data as Servicio[]) ?? []))
    supabase.from('precios_programa').select('*').lte('vigente_desde', hoyISO()).order('vigente_desde', { ascending: false })
      .then(({ data }) => setPreciosProg((data as PrecioPrograma[]) ?? []))
    const id = params.get('vehiculo')
    if (id) supabase.from('vehiculos').select('*, clientes(*), cilindros(*)').eq('id', id).maybeSingle().then(({ data }) => data && elegirVehiculo(data as Vehiculo))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sucursal) return
    supabase.from('profiles').select('*').eq('activo', true).eq('sucursal_id', sucursal).in('rol', ['tecnico', 'ayudante']).order('nombre')
      .then(({ data }) => setPersonal((data as Perfil[]) ?? []))
  }, [sucursal])

  function elegirVehiculo(v: Vehiculo) {
    setVeh(v); setCils([])
    if (v.sucursal_id) setSucursal(v.sucursal_id)
  }

  /** Precio del programa vigente hoy para un servicio (la lista ya viene ordenada de más nuevo a más viejo) */
  const precioProg = (servicioId: string) => preciosProg.find((p) => p.servicio_id === servicioId)
  const cilindrosActivos: Cilindro[] = (veh?.cilindros ?? []).filter((c) => c.activo).sort((a, b) => a.posicion - b.posicion)
  const hayRecal = Object.keys(elegidos).some((id) => servicios.find((s) => s.id === id)?.actualiza === 'recalificacion')

  function marcar(s: Servicio, si: boolean) {
    const n = { ...elegidos }
    if (si) n[s.id] = Number(s.precio_base) > 0 ? String(s.precio_base) : ''
    else delete n[s.id]
    setElegidos(n)
    if (si && s.actualiza === 'recalificacion' && cilindrosActivos.length === 1) setCils([cilindrosActivos[0].id])
  }

  const totales = useMemo(() => {
    let serv = 0, prog = 0
    const faltaPrecioProg: string[] = []
    Object.entries(elegidos).forEach(([id, precio]) => {
      if (esPrograma) {
        const pp = precioProg(id)
        if (!pp) faltaPrecioProg.push(servicios.find((s) => s.id === id)?.nombre ?? '')
        serv += Number(pp?.precio_total ?? 0); prog += Number(pp?.paga_programa ?? 0)
      } else serv += Number(precio) || 0
    })
    const prod = productos.reduce((a, l) => a + l.cantidad * l.precio, 0)
    return { serv, prog, prod, total: serv + prod, cliente: serv + prod - prog, faltaPrecioProg }
  }, [elegidos, esPrograma, productos, preciosProg, servicios]) // eslint-disable-line react-hooks/exhaustive-deps

  async function guardar(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!veh) return setError('Elige el cliente y su vehículo.')
    if (!Object.keys(elegidos).length) return setError('Marca al menos un servicio.')
    if (hayRecal && !cils.length) return setError('Marca qué cilindro(s) se recalifican.')
    const montoPago = pago.activo ? Number(pago.monto) || 0 : 0
    if (pago.activo && montoPago <= 0) return setError('Escribe el monto del pago a cuenta.')
    if (montoPago > totales.cliente) return setError(`El pago a cuenta no puede ser mayor a lo que paga el cliente (${bs(totales.cliente)}).`)
    if (totales.faltaPrecioProg.length) return setError(`Falta el precio del programa para: ${totales.faltaPrecioProg.join(', ')}. Un socio lo carga en Configuración → Precios del programa.`)
    setGuardando(true)
    const { data, error } = await supabase.rpc('crear_orden', {
      p: {
        tipo: 'taller', sucursal_id: sucursal, vehiculo_id: veh.id, es_programa: esPrograma,
        tecnico_id: f.tecnico_id || null, ayudante_id: f.ayudante_id || null, observaciones: f.observaciones,
        cilindros_ids: hayRecal ? cils : [],
        servicios: Object.entries(elegidos).map(([servicio_id, precio]) => ({ servicio_id, precio: Number(precio) || 0 })),
        productos: productos.map((l) => ({ producto_id: l.p.id, cantidad: l.cantidad, precio_unitario: l.precio, nro_serie: l.serie || null })),
        pago: montoPago > 0 ? { monto: montoPago, forma: pago.forma, cuenta_id: pago.forma === 'deposito' ? pago.cuenta_id || null : null } : null,
      },
    })
    setGuardando(false)
    if (error) { setError(mensajeError(error)); window.scrollTo(0, 0); return }
    nav(`/ordenes/${data}`, { replace: true })
  }

  if (!puede('ordenes', 'editar')) return <div className="tarjeta"><h2>Sin permiso</h2><p>Tu usuario solo puede ver las órdenes.</p></div>

  return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/ordenes">← Órdenes de trabajo</Link></p>
      <div className="encabezado encabezado-tipos"><div><h1>Nueva orden de trabajo</h1><p>Sucursal <SelectorSucursal valor={sucursal} cambiar={setSucursal} /></p></div>
        {tipo && <TiposOrden actual={tipo} vehiculo={params.get('vehiculo')} />}
      </div>
      <Aviso tipo="error">{error}</Aviso>

      {!tipo ? (
        <div className="tarjeta">
          <h2>¿Qué vas a registrar?</h2>
          <p className="ayuda" style={{ marginTop: 0 }}>Elige una opción para continuar.</p>
          <TiposOrden actual={null} vehiculo={params.get('vehiculo')} grande />
        </div>
      ) : <>

      <div className="tarjeta">
        <h2>1. Cliente y vehículo</h2>
        {veh ? (
          <div className="encabezado" style={{ marginBottom: 0 }}>
            <div>
              <strong style={{ fontSize: '1.2rem' }}>{veh.placa}</strong> · {veh.clientes?.nombre} · {veh.clientes?.whatsapp}
              <div className="ayuda">{veh.tipo_kit ?? 'Kit sin registrar'} · cilindros: <CilindrosResumen cilindros={veh.cilindros} /></div>
            </div>
            <button type="button" className="sec chico" onClick={() => { setVeh(null); setCils([]) }}>Cambiar</button>
          </div>
        ) : <BuscarVehiculo onElegir={elegirVehiculo} />}
      </div>

      {veh && (
        <form onSubmit={guardar}>
          <div className="tarjeta">
            <h2>2. Servicios</h2>
            {esPrograma && <p className="ayuda" style={{ marginTop: 0 }}>Los precios del programa son fijos y salen de Configuración → Precios del programa (los vigentes hoy).</p>}
            <div className="tabla-env">
              <table>
                <thead><tr><th style={{ width: 40 }}></th><th>Servicio</th>{esPrograma ? <><th className="num">Precio programa</th><th className="num">Paga el programa</th><th className="num">Paga el cliente</th></> : <th className="num">Precio (Bs)</th>}</tr></thead>
                <tbody>
                  {servicios.map((s) => {
                    const si = s.id in elegidos
                    const pp = precioProg(s.id)
                    return (
                      <tr key={s.id} style={{ background: si ? '#fff6f7' : undefined }}>
                        <td><input type="checkbox" style={{ width: 18, height: 18 }} checked={si} onChange={(e) => marcar(s, e.target.checked)} aria-label={s.nombre} /></td>
                        <td onClick={() => marcar(s, !si)} style={{ cursor: 'pointer' }}><strong>{s.nombre}</strong></td>
                        {esPrograma ? (
                          pp ? <>
                            <td className="num">{bs(pp.precio_total)}</td><td className="num">{bs(pp.paga_programa)}</td><td className="num">{bs(Number(pp.precio_total) - Number(pp.paga_programa))}</td>
                          </> : <td colSpan={3} className="ayuda" style={{ textAlign: 'right' }}>Sin precio del programa</td>
                        ) : (
                          <td className="num">
                            {si ? <input type="number" step="0.01" min="0" required style={{ width: 120 }} value={elegidos[s.id]} onChange={(e) => setElegidos({ ...elegidos, [s.id]: e.target.value })} />
                              : <span className="ayuda">{Number(s.precio_base) > 0 ? bs(s.precio_base) : '—'}</span>}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {hayRecal && (
              <div className="tarjeta" style={{ padding: 12, marginTop: 12, background: '#fcfcfc' }}>
                <label>¿Qué cilindro(s) se recalifican? *</label>
                {cilindrosActivos.length === 0 && <p className="ayuda">Este vehículo no tiene cilindros registrados. Agrégalos en su ficha.</p>}
                {cilindrosActivos.map((c) => (
                  <label key={c.id} style={{ fontWeight: 400, display: 'flex', gap: 8, alignItems: 'center', margin: '6px 0' }}>
                    <input type="checkbox" style={{ width: 18, height: 18 }} checked={cils.includes(c.id)}
                      onChange={(e) => setCils(e.target.checked ? [...cils, c.id] : cils.filter((x) => x !== c.id))} />
                    Cilindro {c.posicion} {c.tamano && `(${c.tamano})`} {c.nro_serie && `· N° ${c.nro_serie}`}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="tarjeta">
            <h2>3. Productos que se le venden</h2>
            <p className="ayuda" style={{ marginTop: 0 }}>Cilindros, kits, accesorios u otros productos que el cliente paga aparte del servicio. Los repuestos que el técnico usa dentro del servicio los anota él después.</p>
            <ProductosEditables sucursalId={sucursal} lineas={productos} cambiar={setProductos} titulo="Agregar producto vendido" />
          </div>

          <div className="tarjeta">
            <h2>4. Precio</h2>
            <table style={{ maxWidth: 460 }}><tbody>
              <tr><td>Servicios</td><td className="num">{bs(totales.serv)}</td></tr>
              <tr><td>Productos vendidos</td><td className="num">{bs(totales.prod)}</td></tr>
              <tr><td><strong>Total de la orden</strong></td><td className="num"><strong>{bs(totales.total)}</strong></td></tr>
              {esPrograma && <tr><td>Paga el programa</td><td className="num">{bs(totales.prog)}</td></tr>}
              <tr><td><strong>A cobrar al cliente</strong></td><td className="num"><strong style={{ color: 'var(--rojo)' }}>{bs(totales.cliente)}</strong></td></tr>
              {pago.activo && <>
                <tr><td>Pago a cuenta</td><td className="num">− {bs(Number(pago.monto) || 0)}</td></tr>
                <tr><td><strong>Saldo pendiente</strong></td><td className="num"><strong>{bs(Math.max(totales.cliente - (Number(pago.monto) || 0), 0))}</strong></td></tr>
              </>}
            </tbody></table>
            {puedeCobrar && totales.cliente > 0 && (
              <div className="tarjeta" style={{ padding: 12, marginTop: 12, background: '#fcfcfc', maxWidth: 560 }}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="checkbox" style={{ width: 18, height: 18 }} checked={pago.activo}
                    onChange={(e) => setPago({ ...pago, activo: e.target.checked, monto: e.target.checked && !pago.monto ? '' : pago.monto })} />
                  El cliente deja un pago a cuenta
                </label>
                {pago.activo && (
                  <div className="campos" style={{ marginTop: 8 }}>
                    <div className="campo"><label>Monto (Bs) *</label><input type="number" step="0.01" min="0.01" max={totales.cliente} required value={pago.monto} onChange={(e) => setPago({ ...pago, monto: e.target.value })} /></div>
                    <div className="campo"><label>Forma de pago</label>
                      <select value={pago.forma} onChange={(e) => setPago({ ...pago, forma: e.target.value })}>
                        <option value="efectivo">Efectivo</option><option value="qr">QR</option><option value="deposito">Depósito</option>
                      </select>
                      {pago.forma === 'qr' && <div className="ayuda">Entra a la cuenta QR de la sucursal.</div>}
                    </div>
                    {pago.forma === 'deposito' && <ElegirCuenta valor={pago.cuenta_id} cambiar={(id) => setPago({ ...pago, cuenta_id: id })} sucursalId={sucursal} />}
                  </div>
                )}
                <p className="ayuda" style={{ marginBottom: 0 }}>Se registra como adelanto en la caja de hoy, junto con la orden. Si paga el total, queda como pago total.</p>
              </div>
            )}
          </div>

          <div className="tarjeta">
            <h2>5. Técnico y observaciones</h2>
            <div className="campos">
              <div className="campo"><label>Técnico</label>
                <select value={f.tecnico_id} onChange={(e) => setF({ ...f, tecnico_id: e.target.value })}>
                  <option value="">Sin asignar</option>
                  {personal.filter((p) => p.rol === 'tecnico').map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </select>
              </div>
              <div className="campo"><label>Ayudante</label>
                <select value={f.ayudante_id} onChange={(e) => setF({ ...f, ayudante_id: e.target.value })}>
                  <option value="">Ninguno</option>
                  {personal.filter((p) => p.id !== f.tecnico_id).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </select>
              </div>
              <div className="campo ancho"><label>Observaciones de la recepción</label>
                <textarea rows={2} value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} placeholder="Ej: cliente reporta que se apaga en ralentí…" />
              </div>
            </div>
            <div className="acciones acciones-guardar">
              <button className="boton-guardar" data-ico="-" disabled={guardando}><Icono n="guardar" tam={24} />{guardando ? 'Guardando…' : 'Guardar orden de trabajo'}</button>
              <Link className="boton sec" to="/ordenes">Cancelar</Link>
            </div>
          </div>
        </form>
      )}
      </>}
    </>
  )
}
