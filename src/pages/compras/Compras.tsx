import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fecha, hoyISO, mensajeError } from '../../lib/formato'
import { subirComprobante, verComprobante } from '../../lib/archivos'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import ElegirGasto from '../../components/ElegirGasto'
import PagarEgreso from '../../components/PagarEgreso'
import { ListaSolicitudes, PedirPago, type SolicitudPago } from '../../components/SolicitudesPago'
import DevolverProveedor from './DevolverProveedor'
import FichaProveedor from './FichaProveedor'
import type { CompraFila, Proveedor, ProveedorResumen } from '../../types'

type Pestana = 'aprobar' | 'curso' | 'pagos' | 'todas' | 'proveedores'
interface Prod { id: string; codigo: string; nombre: string; costo: number }
interface Item { producto_id: string; cantidad: string; costo_unitario: string; descuento: string }
interface Nueva { sucursal_id: string; proveedor_id: string; tipo: 'inventario' | 'gasto'; concepto_id: string; detalle: string; monto_total: string; items: Item[]
  con_factura: boolean; nro_factura: string; fecha_factura: string; forma_pago: 'contado' | 'credito'; fecha_vencimiento: string; descuento: string }

const ESTADO: Record<string, [string, string]> = { por_aprobar: ['Por aprobar', 'amarillo'], aprobada: ['Aprobada', 'verde'], rechazada: ['Rechazada', 'rojo'], anulada: ['Anulada', ''] }

export default function Compras() {
  const { esSocio, puede, sucursales, perfil, nombreSucursal } = useAuth()
  const editar = puede('compras', 'editar')
  const [p, setP] = useState<Pestana>('aprobar')
  const [suc, setSuc] = useState('')
  const [lista, setLista] = useState<CompraFila[] | null>(null)
  const [provs, setProvs] = useState<ProveedorResumen[]>([])
  const [iva, setIva] = useState(13)
  const [ficha, setFicha] = useState<ProveedorResumen | null>(null)
  const [devolver, setDevolver] = useState<CompraFila | null>(null)
  const [prods, setProds] = useState<Prod[]>([])
  const [limite, setLimite] = useState(0)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [nueva, setNueva] = useState<Nueva | null>(null)
  const [foto, setFoto] = useState<File | null>(null)
  const [prov, setProv] = useState<Partial<Proveedor> | null>(null)
  const [ver, setVer] = useState<{ c: CompraFila; items: { cantidad: number; costo_unitario: number; descuento: number; costo_final: number | null; productos: { codigo: string; nombre: string } | null }[] } | null>(null)
  const [pagar, setPagar] = useState<CompraFila | null>(null)
  const [pedir, setPedir] = useState<{ c: CompraFila; libre: number } | null>(null)
  const [solicitudes, setSolicitudes] = useState<SolicitudPago[]>([])
  const [rechazar, setRechazar] = useState<{ c: CompraFila; anular: boolean } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [recSeries, setRecSeries] = useState<{ c: CompraFila; items: { id: string; cantidad: number; productos: { nombre: string; lleva_serie: boolean } | null }[]; series: Record<string, string> } | null>(null)
  const ok = (m: string) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }

  const cargar = useCallback(async () => {
    const [a, b, c, d, e] = await Promise.all([
      supabase.rpc('compras_lista2', { p_sucursal: esSocio ? suc || null : null }),
      supabase.rpc('proveedores_resumen'),
      supabase.from('productos').select('id, codigo, nombre, costo').eq('activo', true).order('nombre'),
      supabase.from('configuracion').select('limite_compra_doble, iva_pct').eq('id', 1).maybeSingle(),
      supabase.rpc('pagos_solicitudes_lista', { p_sucursal: esSocio ? suc || null : null }),
    ])
    // si todavía no se pegó el archivo 16, la lista de pagos pedidos queda vacía sin molestar
    setSolicitudes(e.error ? [] : ((e.data as SolicitudPago[]) ?? []))
    if (a.error) err(a.error)
    setLista((a.data as CompraFila[]) ?? []); setProvs((b.data as ProveedorResumen[]) ?? []); setProds((c.data as Prod[]) ?? [])
    setLimite(Number(d.data?.limite_compra_doble ?? 0)); setIva(Number(d.data?.iva_pct ?? 13))
  }, [suc, esSocio])
  useEffect(() => { cargar() }, [cargar])

  const subNueva = nueva ? (nueva.tipo === 'inventario' ? nueva.items.reduce((a, i) => a + (Number(i.cantidad) || 0) * (Number(i.costo_unitario) || 0) - (Number(i.descuento) || 0), 0) : Number(nueva.monto_total) || 0) : 0
  const totalNueva = Math.max(subNueva - (Number(nueva?.descuento) || 0), 0)
  const cfNueva = nueva?.con_factura ? Math.round(totalNueva * iva) / 100 : 0
  const provElegido = provs.find((x) => x.id === nueva?.proveedor_id)
  const filas = (lista ?? []).filter((c) => p === 'aprobar' ? c.estado === 'por_aprobar'
    : p === 'curso' ? c.estado === 'aprobada' && (Number(c.saldo) > 0 || (c.tipo === 'inventario' && !c.recibida)) : true)
  const pagosPendientes = solicitudes.filter((x) => x.estado === 'por_aprobar')
  const porAprobar = (lista ?? []).filter((c) => c.estado === 'por_aprobar').length + pagosPendientes.length
  const pedidoDe = (id: string) => pagosPendientes.filter((x) => x.compra_id === id).reduce((a, x) => a + Number(x.monto), 0)

  async function guardarCompra(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      const comprobante = foto ? await subirComprobante('compras', foto) : null
      const n = nueva!
      const { error } = await supabase.rpc('crear_compra_factura', { p: {
        sucursal_id: n.sucursal_id || null, proveedor_id: n.proveedor_id, tipo: n.tipo, concepto_id: n.concepto_id || null,
        detalle: n.detalle, monto_total: Number(n.monto_total) || null, comprobante,
        con_factura: n.con_factura, nro_factura: n.nro_factura, fecha_factura: n.fecha_factura || null,
        forma_pago: n.forma_pago, fecha_vencimiento: n.forma_pago === 'credito' ? n.fecha_vencimiento || null : null, descuento: Number(n.descuento) || 0,
        items: n.tipo === 'inventario' ? n.items.filter((i) => i.producto_id).map((i) => ({ producto_id: i.producto_id, cantidad: Number(i.cantidad), costo_unitario: Number(i.costo_unitario), descuento: Number(i.descuento) || 0 })) : [],
      } })
      if (error) throw error
      setNueva(null); ok(esSocio && totalNueva < limite ? 'Compra registrada y aprobada.' : 'Compra registrada. Queda esperando la aprobación de los socios.'); cargar()
    } catch (er) { err(er) } finally { setOcupado(false) }
  }
  async function aprobar(c: CompraFila) {
    const { data, error } = await supabase.rpc('aprobar_compra', { p_compra: c.id })
    if (error) return err(error)
    ok(String(data)); cargar()
  }
  async function confirmarRechazo(motivo: string) {
    const { error } = await supabase.rpc('rechazar_compra', { p_compra: rechazar!.c.id, p_motivo: motivo, p_anular: rechazar!.anular })
    if (error) return err(error)
    setRechazar(null); ok(rechazar!.anular ? 'Compra anulada.' : 'Compra rechazada.'); cargar()
  }
  async function recibir(c: CompraFila) {
    const { data } = await supabase.from('compra_items').select('id, cantidad, productos(nombre, lleva_serie)').eq('compra_id', c.id)
    const items = (data as unknown as NonNullable<typeof recSeries>['items']) ?? []
    if (items.some((i) => i.productos?.lleva_serie)) return setRecSeries({ c, items, series: {} })
    if (!confirm(`¿Llegó la mercadería de la compra N° ${c.numero}? Se suma al stock de ${c.sucursal}.`)) return
    await confirmarRecibir(c, {})
  }
  async function confirmarRecibir(c: CompraFila, series: Record<string, string[]>) {
    const { error } = await supabase.rpc('recibir_compra_series', { p_compra: c.id, p_series: series })
    if (error) return err(error)
    setRecSeries(null); ok('Mercadería recibida: el stock se actualizó.'); cargar()
  }
  async function abrirVer(c: CompraFila) {
    const { data } = await supabase.from('compra_items').select('cantidad, costo_unitario, descuento, costo_final, productos(codigo, nombre)').eq('compra_id', c.id)
    setVer({ c, items: (data as unknown as NonNullable<typeof ver>['items']) ?? [] })
  }
  async function guardarProv(e: FormEvent) {
    e.preventDefault()
    const t = (x: string | null | undefined) => x?.trim() || null
    const d = { nombre: prov!.nombre!.trim(), razon_social: t(prov!.razon_social), nit: t(prov!.nit), direccion: t(prov!.direccion), telefono: t(prov!.telefono),
      contacto: t(prov!.contacto), correo: t(prov!.correo), condicion_pago: prov!.condicion_pago ?? 'contado',
      dias_credito: prov!.condicion_pago === 'credito' ? Number(prov!.dias_credito) || 0 : 0, notas: t(prov!.notas), activo: prov!.activo ?? true }
    const { error } = prov!.id ? await supabase.from('proveedores').update(d).eq('id', prov!.id) : await supabase.from('proveedores').insert(d)
    if (error) return err(error)
    setProv(null); ok('Proveedor guardado.'); cargar()
  }
  const setItem = (i: number, x: Partial<Item>) => setNueva({ ...nueva!, items: nueva!.items.map((it, j) => j === i ? { ...it, ...x } : it) })

  return (
    <>
      <div className="encabezado">
        <div><h1>Compras</h1><p>Compras a proveedores · desde {bs(limite)} necesitan la aprobación de los dos socios</p></div>
        <div className="acciones" style={{ marginTop: 0 }}>
          {esSocio && (
            <select value={suc} onChange={(e) => setSuc(e.target.value)} style={{ width: 'auto', fontWeight: 700 }} aria-label="Sucursal">
              <option value="">Las dos sucursales</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          )}
          {editar && <button onClick={() => { setFoto(null); setNueva({ sucursal_id: esSocio ? suc || sucursales[0]?.id || '' : perfil?.sucursal_id ?? '', proveedor_id: '', tipo: 'inventario', concepto_id: '', detalle: '', monto_total: '', items: [{ producto_id: '', cantidad: '1', costo_unitario: '', descuento: '' }], con_factura: true, nro_factura: '', fecha_factura: hoyISO(), forma_pago: 'contado', fecha_vencimiento: '', descuento: '' }) }}>+ Nueva compra</button>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      <div className="pestanas">
        <button className={p === 'aprobar' ? 'activa' : ''} onClick={() => setP('aprobar')}>Por aprobar ({porAprobar})</button>
        <button className={p === 'curso' ? 'activa' : ''} onClick={() => setP('curso')}>Por recibir o pagar</button>
        <button className={p === 'pagos' ? 'activa' : ''} onClick={() => setP('pagos')}>Pagos pedidos</button>
        <button className={p === 'todas' ? 'activa' : ''} onClick={() => setP('todas')}>Todas</button>
        <button className={p === 'proveedores' ? 'activa' : ''} onClick={() => setP('proveedores')}>Proveedores</button>
      </div>

      {p === 'aprobar' && pagosPendientes.length > 0 && (
        <div className="tarjeta">
          <h2 style={{ marginTop: 0 }}>Pagos por aprobar ({pagosPendientes.length})</h2>
          <ListaSolicitudes lista={solicitudes} esSocio={esSocio} miId={perfil?.id ?? null} soloPendientes mostrarSucursal={esSocio && !suc}
            onCambio={(m) => { m.startsWith('Error:') ? err(m.slice(7)) : ok(m); cargar() }} />
          {!esSocio && <p className="ayuda">Un socio tiene que aprobarlos. Hasta entonces el dinero no sale.</p>}
        </div>
      )}

      {p === 'pagos' && (
        <div className="tarjeta">
          <ListaSolicitudes lista={solicitudes} esSocio={esSocio} miId={perfil?.id ?? null} soloPendientes={false} mostrarSucursal={esSocio && !suc}
            onCambio={(m) => { m.startsWith('Error:') ? err(m.slice(7)) : ok(m); cargar() }} />
          <p className="ayuda">La secretaria pide el pago de una compra aprobada; un socio lo aprueba (recién ahí se registra el pago y sale el dinero) o lo rechaza con motivo. Se muestran los últimos 60 días.</p>
        </div>
      )}

      {p !== 'proveedores' && p !== 'pagos' && (
        <div className="tarjeta">
          {!lista ? <div className="cargando">Cargando…</div> : filas.length === 0 ? <p className="ayuda">No hay compras aquí.</p> : (
            <div className="tabla-env"><table>
              <thead><tr><th>N°</th><th>Fecha</th><th>Proveedor</th><th>Qué se compra</th>{esSocio && !suc && <th>Sucursal</th>}<th className="num">Monto</th><th className="num">Saldo</th><th>Estado</th><th>Aprobaciones</th><th></th></tr></thead>
              <tbody>
                {filas.map((c) => {
                  const saldo = Number(c.saldo)
                  const vencida = c.estado === 'aprobada' && saldo > 0 && c.fecha_pago_prevista && c.fecha_pago_prevista < hoyISO()
                  return (
                    <tr key={c.id} className={c.estado === 'anulada' || c.estado === 'rechazada' ? 'anulado' : ''}>
                      <td><a href="#" onClick={(e) => { e.preventDefault(); abrirVer(c) }}>{c.numero}</a></td><td>{fecha(c.fecha)}</td><td>{c.proveedor}{c.con_factura ? <div className="ayuda">Factura {c.nro_factura}</div> : <div className="ayuda">Sin factura</div>}</td>
                      <td>{c.tipo === 'inventario' ? <span className="chip">Inventario</span> : <span className="chip amarillo">Gasto</span>} {c.concepto}{c.detalle && <div className="ayuda">{c.detalle}</div>}</td>
                      {esSocio && !suc && <td>{c.sucursal}</td>}
                      <td className="num" style={{ fontWeight: 700 }}>{bs(c.monto_total)}</td>
                      <td className="num">{c.estado === 'aprobada' ? bs(saldo) : '—'}{c.forma_pago === 'credito' && <div><span className="chip">Crédito</span></div>}
                        {c.fecha_pago_prevista && saldo > 0 && c.estado === 'aprobada' && <div className="ayuda" style={vencida ? { color: 'var(--rojo)', fontWeight: 700 } : undefined}>{vencida ? 'venció' : 'vence'} el {fecha(c.fecha_pago_prevista)}</div>}
                        {Number(c.devuelto) > 0 && <div className="ayuda">devuelto {bs(c.devuelto)}</div>}
                        {pedidoDe(c.id) > 0 && <div><span className="chip amarillo">pago pedido {bs(pedidoDe(c.id))}</span></div>}</td>
                      <td><span className={'chip ' + ESTADO[c.estado][1]}>{ESTADO[c.estado][0]}</span>
                        {c.tipo === 'inventario' && c.estado === 'aprobada' && <div className="ayuda">{c.recibida ? 'Recibida' : 'Falta recibir'}</div>}
                        {c.motivo && <div className="ayuda">{c.motivo}</div>}</td>
                      <td className="ayuda">{c.aprobado1 ?? '—'}{c.necesita_dos && <> · {c.aprobado2 ?? <strong style={{ color: 'var(--rojo)' }}>falta el 2.º socio</strong>}</>}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {esSocio && c.estado === 'por_aprobar' && c.aprobado1_id !== perfil?.id && <><button className="chico" onClick={() => aprobar(c)}>Aprobar</button>{' '}</>}
                        {esSocio && c.estado === 'por_aprobar' && <><button className="sec chico" onClick={() => setRechazar({ c, anular: false })}>Rechazar</button>{' '}</>}
                        {editar && c.estado === 'aprobada' && c.tipo === 'inventario' && !c.recibida && <><button className="chico" onClick={() => recibir(c)}>Recibir</button>{' '}</>}
                        {esSocio && c.estado === 'aprobada' && saldo > 0 && <><button className="chico" onClick={() => setPagar(c)}>Pagar</button>{' '}</>}
                        {!esSocio && editar && c.estado === 'aprobada' && saldo - pedidoDe(c.id) > 0 && <><button className="chico" onClick={() => setPedir({ c, libre: Math.round((saldo - pedidoDe(c.id)) * 100) / 100 })}>Pedir pago</button>{' '}</>}
                        {editar && c.estado === 'aprobada' && c.tipo === 'inventario' && c.recibida && <><button className="sec chico" onClick={() => setDevolver(c)}>Devolver</button>{' '}</>}
                        {esSocio && c.estado === 'aprobada' && !c.recibida && Number(c.pagado) === 0 && <button className="sec chico" onClick={() => setRechazar({ c, anular: true })}>Anular</button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table></div>
          )}
          <p className="ayuda">Si la registra un socio, su registro cuenta como su aprobación. Las de inventario se marcan como "Recibir" cuando llega la mercadería: así se suma al stock y el costo del producto se actualiza con el <strong>costo promedio</strong> (si hay factura, sin el {iva} % de crédito fiscal). Los pagos a proveedores: la secretaria los <strong>pide</strong> y un socio los <strong>aprueba</strong> (recién ahí sale el dinero); un socio también puede pagar directamente. Se pueden hacer pagos parciales.</p>
        </div>
      )}

      {p === 'proveedores' && (
        <div className="tarjeta">
          {editar && <div className="acciones" style={{ marginTop: 0, marginBottom: 10 }}><button onClick={() => setProv({})}>+ Nuevo proveedor</button></div>}
          <div className="tabla-env"><table>
            <thead><tr><th>Proveedor</th><th>NIT</th><th>Contacto</th><th>Condición</th><th className="num">Comprado</th><th className="num">Le debemos</th><th>Estado</th><th></th></tr></thead>
            <tbody>
              {provs.length === 0 && <tr><td colSpan={8} className="ayuda">Todavía no hay proveedores.</td></tr>}
              {provs.map((x) => (
                <tr key={x.id} className={x.activo ? '' : 'anulado'}>
                  <td><a href="#" onClick={(e) => { e.preventDefault(); setFicha(x) }}><strong>{x.nombre}</strong></a>{x.razon_social && <div className="ayuda">{x.razon_social}</div>}</td>
                  <td>{x.nit ?? '—'}</td><td>{x.contacto ?? '—'}{x.telefono && <div className="ayuda">{x.telefono}</div>}</td>
                  <td>{x.condicion_pago === 'credito' ? `Crédito ${x.dias_credito} días` : 'Contado'}</td>
                  <td className="num">{bs(x.comprado)}<div className="ayuda">{x.compras} compra(s)</div></td>
                  <td className="num" style={{ fontWeight: 700 }}>{bs(x.saldo)}{Number(x.vencido) > 0 && <div className="ayuda" style={{ color: 'var(--rojo)' }}>vencido {bs(x.vencido)}</div>}</td>
                  <td>{x.activo ? <span className="chip verde">Activo</span> : <span className="chip">Inactivo</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}><button className="sec chico" onClick={() => setFicha(x)}>Historial</button>{' '}{editar && <button className="sec chico" onClick={() => setProv(x)}>Editar</button>}</td></tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {nueva && (
        <Modal titulo="Nueva compra" onCerrar={() => setNueva(null)}>
          <form onSubmit={guardarCompra}>
            <div className="campos">
              {esSocio
                ? <div className="campo"><label>Sucursal *</label><select required value={nueva.sucursal_id} onChange={(e) => setNueva({ ...nueva, sucursal_id: e.target.value })}>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>
                : <div className="campo"><label>Sucursal</label><input disabled value={nombreSucursal(perfil?.sucursal_id ?? null)} /></div>}
              <div className="campo"><label>Proveedor *</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select required value={nueva.proveedor_id} onChange={(e) => { const pv = provs.find((x) => x.id === e.target.value); setNueva({ ...nueva, proveedor_id: e.target.value, forma_pago: pv?.condicion_pago ?? 'contado' }) }}>
                    <option value="">Elegir…</option>{provs.filter((x) => x.activo).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                  </select>
                  <button type="button" className="sec chico" onClick={() => setProv({})}>+ Nuevo</button>
                </div></div>
              <div className="campo ancho"><label>¿Qué se compra? *</label>
                <label style={{ fontWeight: 400, display: 'inline-block', marginRight: 16 }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={nueva.tipo === 'inventario'} onChange={() => setNueva({ ...nueva, tipo: 'inventario' })} />Productos para el inventario (filtros, repuestos, cilindros…)</label>
                <label style={{ fontWeight: 400, display: 'inline-block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={nueva.tipo === 'gasto'} onChange={() => setNueva({ ...nueva, tipo: 'gasto' })} />Un gasto (herramientas, arreglos, publicidad…)</label>
              </div>
            </div>
            {nueva.tipo === 'inventario' ? (
              <table style={{ margin: '6px 0 10px' }}>
                <thead><tr><th>Producto</th><th className="num">Cantidad</th><th className="num">Precio unit. (Bs)</th><th className="num">Desc. (Bs)</th><th className="num">Subtotal</th><th></th></tr></thead>
                <tbody>{nueva.items.map((it, i) => (
                  <tr key={i}>
                    <td><select required value={it.producto_id} onChange={(e) => { const pr = prods.find((x) => x.id === e.target.value); setItem(i, { producto_id: e.target.value, costo_unitario: it.costo_unitario || String(pr?.costo ?? '') }) }}>
                      <option value="">Elegir…</option>{prods.map((x) => <option key={x.id} value={x.id}>{x.codigo} · {x.nombre}</option>)}</select></td>
                    <td className="num"><input type="number" step="0.01" min="0.01" required style={{ width: 80 }} value={it.cantidad} onChange={(e) => setItem(i, { cantidad: e.target.value })} /></td>
                    <td className="num"><input type="number" step="0.01" min="0" required style={{ width: 90 }} value={it.costo_unitario} onChange={(e) => setItem(i, { costo_unitario: e.target.value })} /></td>
                    <td className="num"><input type="number" step="0.01" min="0" style={{ width: 75 }} value={it.descuento} onChange={(e) => setItem(i, { descuento: e.target.value })} /></td>
                    <td className="num">{bs((Number(it.cantidad) || 0) * (Number(it.costo_unitario) || 0) - (Number(it.descuento) || 0))}</td>
                    <td>{nueva.items.length > 1 && <button type="button" className="sec chico" onClick={() => setNueva({ ...nueva, items: nueva.items.filter((_, j) => j !== i) })}>Quitar</button>}</td>
                  </tr>))}</tbody>
                <tfoot><tr><td colSpan={6}><button type="button" className="sec chico" onClick={() => setNueva({ ...nueva, items: [...nueva.items, { producto_id: '', cantidad: '1', costo_unitario: '', descuento: '' }] })}>+ Otro producto</button></td></tr></tfoot>
              </table>
            ) : (
              <div className="campos">
                <ElegirGasto valor={nueva.concepto_id} cambiar={(id) => setNueva({ ...nueva, concepto_id: id })} />
                <div className="campo"><label>Monto total (Bs) *</label><input type="number" step="0.01" min="0.01" required value={nueva.monto_total} onChange={(e) => setNueva({ ...nueva, monto_total: e.target.value })} /></div>
              </div>
            )}
            <div className="campos">
              <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={nueva.con_factura} onChange={(e) => setNueva({ ...nueva, con_factura: e.target.checked })} /> Con factura</label></div>
              {nueva.con_factura && <div className="campo"><label>N° de factura *</label><input required value={nueva.nro_factura} onChange={(e) => setNueva({ ...nueva, nro_factura: e.target.value })} /></div>}
              <div className="campo"><label>Fecha de {nueva.con_factura ? 'la factura' : 'la compra'} *</label><input type="date" required max={hoyISO()} value={nueva.fecha_factura} onChange={(e) => setNueva({ ...nueva, fecha_factura: e.target.value })} /></div>
              <div className="campo"><label>Forma de pago *</label><select value={nueva.forma_pago} onChange={(e) => setNueva({ ...nueva, forma_pago: e.target.value as 'contado' | 'credito' })}><option value="contado">Al contado</option><option value="credito">A crédito</option></select></div>
              {nueva.forma_pago === 'credito' && <div className="campo"><label>Vence el</label><input type="date" min={nueva.fecha_factura} value={nueva.fecha_vencimiento} onChange={(e) => setNueva({ ...nueva, fecha_vencimiento: e.target.value })} />
                <div className="ayuda">Vacío = {provElegido?.dias_credito || 1} día(s) después de la factura (condición del proveedor).</div></div>}
              <div className="campo"><label>Descuento general (Bs)</label><input type="number" step="0.01" min="0" value={nueva.descuento} onChange={(e) => setNueva({ ...nueva, descuento: e.target.value })} /></div>
              <div className="campo ancho"><label>Detalle</label><input value={nueva.detalle} onChange={(e) => setNueva({ ...nueva, detalle: e.target.value })} placeholder="Ej: pedido de fin de mes" /></div>
              <div className="campo"><label>Foto de la factura o cotización</label><input type="file" accept="image/*,application/pdf" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></div>
            </div>
            <div className="resumen-factura">
              <div><span>Subtotal</span><strong>{bs(subNueva)}</strong></div>
              {Number(nueva.descuento) > 0 && <div><span>Descuento</span><strong>− {bs(Number(nueva.descuento))}</strong></div>}
              <div><span>Total a pagar</span><strong style={{ fontSize: 18 }}>{bs(totalNueva)}</strong></div>
              {nueva.con_factura && <><div><span>Crédito fiscal IVA {iva} %</span><strong>{bs(cfNueva)}</strong></div><div><span>Base (sin impuesto)</span><strong>{bs(totalNueva - cfNueva)}</strong></div></>}
            </div>
            {totalNueva >= limite && totalNueva > 0 && <p><span className="chip amarillo">Necesita la aprobación de los dos socios</span></p>}
            <div className="acciones"><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar compra'}</button><button type="button" className="sec" onClick={() => setNueva(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}

      {prov && (
        <Modal titulo={prov.id ? 'Editar proveedor' : 'Nuevo proveedor'} onCerrar={() => setProv(null)}>
          <form onSubmit={guardarProv}>
            <div className="campos">
              <div className="campo ancho"><label>Nombre *</label><input required value={prov.nombre ?? ''} onChange={(e) => setProv({ ...prov, nombre: e.target.value })} /></div>
              <div className="campo ancho"><label>Razón social</label><input value={prov.razon_social ?? ''} onChange={(e) => setProv({ ...prov, razon_social: e.target.value })} /></div>
              <div className="campo"><label>NIT</label><input value={prov.nit ?? ''} onChange={(e) => setProv({ ...prov, nit: e.target.value })} /></div>
              <div className="campo ancho"><label>Dirección</label><input value={prov.direccion ?? ''} onChange={(e) => setProv({ ...prov, direccion: e.target.value })} /></div>
              <div className="campo"><label>Teléfono / WhatsApp</label><input value={prov.telefono ?? ''} onChange={(e) => setProv({ ...prov, telefono: e.target.value })} /></div>
              <div className="campo"><label>Persona de contacto</label><input value={prov.contacto ?? ''} onChange={(e) => setProv({ ...prov, contacto: e.target.value })} /></div>
              <div className="campo"><label>Correo</label><input type="email" value={prov.correo ?? ''} onChange={(e) => setProv({ ...prov, correo: e.target.value })} /></div>
              <div className="campo"><label>Condición de pago</label><select value={prov.condicion_pago ?? 'contado'} onChange={(e) => setProv({ ...prov, condicion_pago: e.target.value as 'contado' | 'credito' })}><option value="contado">Contado</option><option value="credito">Crédito</option></select></div>
              {prov.condicion_pago === 'credito' && <div className="campo"><label>Días de crédito</label><input type="number" min="1" value={prov.dias_credito ?? ''} onChange={(e) => setProv({ ...prov, dias_credito: Number(e.target.value) })} /></div>}
              <div className="campo ancho"><label>Notas</label><input value={prov.notas ?? ''} onChange={(e) => setProv({ ...prov, notas: e.target.value })} /></div>
              {prov.id && <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={prov.activo ?? true} onChange={(e) => setProv({ ...prov, activo: e.target.checked })} /> Activo</label></div>}
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setProv(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}

      {ver && (
        <Modal titulo={`Compra N° ${ver.c.numero} · ${ver.c.proveedor}`} onCerrar={() => setVer(null)}>
          <p style={{ marginTop: 0 }}>{fecha(ver.c.fecha)} · {ver.c.sucursal} · registró {ver.c.registrado_por ?? '—'}</p>
          {ver.c.tipo === 'inventario' ? (
            <table><thead><tr><th>Producto</th><th className="num">Cantidad</th><th className="num">Precio</th><th className="num">Desc.</th><th className="num">Subtotal</th><th className="num">Costo real c/u</th></tr></thead>
              <tbody>{ver.items.map((x, i) => <tr key={i}><td>{x.productos?.codigo} · {x.productos?.nombre}</td><td className="num">{x.cantidad}</td><td className="num">{bs(x.costo_unitario)}</td><td className="num">{Number(x.descuento) ? bs(x.descuento) : '—'}</td><td className="num">{bs(x.cantidad * x.costo_unitario - Number(x.descuento))}</td><td className="num">{x.costo_final != null ? bs(x.costo_final) : '—'}</td></tr>)}</tbody>
              <tfoot>{Number(ver.c.descuento) > 0 && <tr><td colSpan={4}>Descuento general</td><td className="num">− {bs(ver.c.descuento)}</td><td></td></tr>}
                <tr style={{ fontWeight: 700 }}><td colSpan={4}>Total</td><td className="num">{bs(ver.c.monto_total)}</td><td></td></tr></tfoot></table>
          ) : <p>{ver.c.concepto} · <strong>{bs(ver.c.monto_total)}</strong></p>}
          <p className="ayuda">{ver.c.con_factura ? `Factura N° ${ver.c.nro_factura} del ${fecha(ver.c.fecha_factura)} · crédito fiscal ${bs(ver.c.credito_fiscal)}` : 'Sin factura'} · {ver.c.forma_pago === 'credito' ? `a crédito, vence el ${fecha(ver.c.fecha_vencimiento)}` : 'al contado'}
            {ver.c.estado === 'aprobada' && <> · pagado {bs(ver.c.pagado)}{Number(ver.c.notas_credito) > 0 && <> · notas de crédito {bs(ver.c.notas_credito)}</>} · saldo <strong>{bs(ver.c.saldo)}</strong></>}</p>
          {ver.c.tipo === 'inventario' && <p className="ayuda">"Costo real c/u" es lo que se suma al costo promedio: con los descuentos{ver.c.con_factura ? ` y sin el ${iva} % de crédito fiscal` : ''}.</p>}
          {ver.c.detalle && <p className="ayuda">{ver.c.detalle}</p>}
          <div className="acciones">{ver.c.comprobante && <button className="sec" onClick={() => verComprobante(ver.c.comprobante!).catch(err)}>Ver cotización / factura</button>}<button className="sec" onClick={() => setVer(null)}>Cerrar</button></div>
        </Modal>
      )}

      {recSeries && (
        <Modal titulo={`Recibir compra N° ${recSeries.c.numero}`} onCerrar={() => setRecSeries(null)}>
          <p style={{ marginTop: 0 }}>Escribe los números de serie de los cilindros o equipos que llegaron (separados por coma).</p>
          {recSeries.items.filter((i) => i.productos?.lleva_serie).map((i) => (
            <div key={i.id} className="campo"><label>{i.productos?.nombre} · {Number(i.cantidad)} unidad(es) *</label>
              <textarea rows={2} value={recSeries.series[i.id] ?? ''} onChange={(e) => setRecSeries({ ...recSeries, series: { ...recSeries.series, [i.id]: e.target.value } })} placeholder="CIL-1001, CIL-1002" /></div>
          ))}
          <div className="acciones">
            <button onClick={() => confirmarRecibir(recSeries.c, Object.fromEntries(Object.entries(recSeries.series).map(([k, v]) => [k, v.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)])))}>Recibir</button>
            <button className="sec" onClick={() => setRecSeries(null)}>Cancelar</button>
          </div>
        </Modal>
      )}
      {ficha && <FichaProveedor prov={ficha} onCerrar={() => setFicha(null)} />}
      {devolver && <DevolverProveedor compra={devolver} onCerrar={() => setDevolver(null)} onListo={(m) => { setDevolver(null); ok(m); cargar() }} />}
      {pedir && <PedirPago compra={{ id: pedir.c.id, numero: pedir.c.numero, proveedor: pedir.c.proveedor }} libre={pedir.libre}
        onCerrar={() => setPedir(null)} onListo={(m) => { setPedir(null); ok(m); setP('pagos'); cargar() }} />}
      {pagar && <PagarEgreso titulo={`Pagar compra N° ${pagar.numero} · ${pagar.proveedor}`} saldo={Number(pagar.saldo)}
        datos={{ tipo: 'compra', compra_id: pagar.id }} onCerrar={() => setPagar(null)} onListo={(m) => { setPagar(null); ok(m); cargar() }} />}
      {rechazar && <ModalMotivo titulo={rechazar.anular ? `Anular compra N° ${rechazar.c.numero}` : `Rechazar compra N° ${rechazar.c.numero}`} onConfirmar={confirmarRechazo} onCerrar={() => setRechazar(null)} />}
    </>
  )
}
