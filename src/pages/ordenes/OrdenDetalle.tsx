import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import OrdenPendiente from './OrdenPendiente'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, enlaceWhatsapp, fecha, fechaHora, mensajeError } from '../../lib/formato'
import { FORMAS, TIPOS_PAGO, nombreCliente, saldoCliente } from '../../lib/estados'
import type { Cilindro, EstadoOrden, Orden, OrdenServicio, Pago, Perfil, PrecioPrograma, Repuesto, Servicio } from '../../types'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import ChipEstado from '../../components/ChipEstado'
import AgregarRepuesto from '../../components/AgregarRepuesto'
import { useIdentidad } from '../../hooks/useIdentidad'
import { CSS_RECIBO, htmlRecibo, imprimirRecibo, type DatosRecibo } from '../../lib/recibo'
import ElegirCuenta from '../../components/ElegirCuenta'
import TrabajoTecnico from './TrabajoTecnico'
import FinanzasOrden from './FinanzasOrden'
import type { DevolucionOrden } from './FinanzasOrden'

const SELECT = '*, vehiculos(placa, tipo_kit), clientes(nombre, whatsapp), servicios(nombre, actualiza)'

export default function OrdenDetalle() {
  const { perfil } = useAuth()
  const { id } = useParams()
  if (id?.startsWith('pendiente-')) return <OrdenPendiente opId={id.slice('pendiente-'.length)} />
  if (perfil?.rol === 'tecnico' || perfil?.rol === 'ayudante') return <TrabajoTecnico />
  return <DetalleOficina />
}

function DetalleOficina() {
  const { id } = useParams()
  const { puede, esSocio, nombreSucursal, perfil } = useAuth()
  const { empresa, logo } = useIdentidad()
  const [verRecibo, setVerRecibo] = useState<DatosRecibo | null>(null)
  const editar = puede('ordenes', 'editar')
  const cobrar = puede('caja', 'editar')
  const [o, setO] = useState<Orden | null>(null)
  const [noExiste, setNoExiste] = useState(false)
  const [reps, setReps] = useState<Repuesto[]>([])
  const [lineas, setLineas] = useState<OrdenServicio[]>([])
  const [servicios, setServicios] = useState<Servicio[]>([])
  const [preciosProg, setPreciosProg] = useState<PrecioPrograma[]>([])
  const [cilsVeh, setCilsVeh] = useState<Cilindro[]>([])
  const [nuevoServ, setNuevoServ] = useState<{ servicio_id: string; precio: string; cils: string[] } | null>(null)
  const [editLinea, setEditLinea] = useState<{ tabla: 'orden_servicios' | 'orden_repuestos'; id: string; campo: 'precio' | 'precio_unitario'; valor: string; titulo: string } | null>(null)
  const [pagos, setPagos] = useState<Pago[]>([])
  const [cobroProg, setCobroProg] = useState<{ estado: string; fecha_pago: string | null; observacion: string | null } | null>(null)
  const [cils, setCils] = useState<Cilindro[]>([])
  const [personal, setPersonal] = useState<Perfil[]>([])
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [cobro, setCobro] = useState<{ items: { forma: string; monto: string; cuenta_id: string }[] } | null>(null)
  const [devs, setDevs] = useState<DevolucionOrden[]>([])
  const [tasas, setTasas] = useState({ iva: 13, it: 3 })
  const [anular, setAnular] = useState<null | { tipo: 'orden' } | { tipo: 'pago'; id: string } | { tipo: 'repuesto'; id: string } | { tipo: 'servicio'; id: string }>(null)

  const cargar = useCallback(async () => {
    supabase.from('programa_cobros').select('estado, fecha_pago, observacion').eq('orden_id', id!).neq('estado', 'anulado').maybeSingle().then(({ data }) => setCobroProg(data ?? null))
    supabase.from('devoluciones').select('id, numero, fecha, forma, monto, motivo, anulado, motivo_anulacion, devolucion_items(producto_id, detalle, cantidad, importe, costo_unitario, reingresa, productos(nombre))').eq('orden_id', id!).order('numero')
      .then(({ data }) => setDevs((data as unknown as DevolucionOrden[]) ?? []))
    supabase.from('configuracion').select('iva_pct, it_pct').eq('id', 1).maybeSingle().then(({ data }) => data && setTasas({ iva: Number(data.iva_pct ?? 13), it: Number(data.it_pct ?? 3) }))
    const { data } = await supabase.from('ordenes').select(SELECT).eq('id', id!).maybeSingle()
    if (!data) { setNoExiste(true); return }
    const ord = data as Orden
    setO(ord)
    const [r, p, us, ls, sv, pp] = await Promise.all([
      supabase.from('orden_repuestos').select('*, productos(codigo, nombre)').eq('orden_id', ord.id).order('creado'),
      supabase.from('pagos').select('*').eq('orden_id', ord.id).order('creado'),
      supabase.from('profiles').select('*'),
      supabase.from('orden_servicios').select('*, servicios(nombre, actualiza)').eq('orden_id', ord.id).order('creado'),
      supabase.from('servicios').select('*').eq('activo', true).order('orden'),
      supabase.from('precios_programa').select('*').order('vigente_desde', { ascending: false }),
    ])
    setLineas((ls.data as OrdenServicio[]) ?? []); setServicios((sv.data as Servicio[]) ?? []); setPreciosProg((pp.data as PrecioPrograma[]) ?? [])
    if (ord.vehiculo_id) {
      const { data: cv } = await supabase.from('cilindros').select('*').eq('vehiculo_id', ord.vehiculo_id).eq('activo', true).order('posicion')
      setCilsVeh((cv as Cilindro[]) ?? [])
    }
    setReps((r.data as Repuesto[]) ?? []); setPagos((p.data as Pago[]) ?? [])
    const perfiles = (us.data as Perfil[]) ?? []
    setNombres(Object.fromEntries(perfiles.map((u) => [u.id, u.nombre ?? ''])))
    setPersonal(perfiles.filter((u) => u.activo && u.sucursal_id === ord.sucursal_id && (u.rol === 'tecnico' || u.rol === 'ayudante')))
    if (ord.cilindros_ids.length) {
      const { data: c } = await supabase.from('cilindros').select('*').in('id', ord.cilindros_ids).order('posicion')
      setCils((c as Cilindro[]) ?? [])
    }
  }, [id])
  useEffect(() => { cargar() }, [cargar])

  if (noExiste) return <div className="tarjeta"><h2>Orden no encontrada</h2><Link to="/ordenes">Volver</Link></div>
  if (!o) return <div className="cargando">Cargando…</div>

  const vig = devs.filter((d) => !d.anulado)
  const devImporte = vig.reduce((a, d) => a + d.devolucion_items.reduce((b, i) => b + Number(i.importe), 0), 0)
  const devCosto = vig.reduce((a, d) => a + d.devolucion_items.filter((i) => i.reingresa).reduce((b, i) => b + Number(i.cantidad) * Number(i.costo_unitario), 0), 0)
  const devSaldo = vig.filter((d) => d.forma === 'saldo').reduce((a, d) => a + Number(d.monto), 0)
  const impuestos = o.con_factura ? Math.round((o.monto_facturado != null ? Number(o.monto_facturado) : Number(o.precio) - devImporte) * (tasas.iva + tasas.it)) / 100 : 0
  const faltaFactura = o.factura_registrada === false
  const saldo = Math.max(saldoCliente(o) - devSaldo, 0)
  const cerrada = o.anulado || o.estado === 'entregado'
  const ok = (m: string) => { setMsg({ t: 'ok', m }); cargar() }
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }

  async function actualizar(cambio: Partial<Orden>, texto: string) {
    const { error } = await supabase.from('ordenes').update(cambio).eq('id', o!.id)
    error ? err(error) : ok(texto)
  }
  const estado = (e: EstadoOrden, texto: string) => actualizar({ estado: e }, texto)

  /** Datos del recibo de un pago (nuevo o ya registrado) */
  function datosRecibo(monto: number, forma: string, pagadoAntes: number, n: number, fecha: Date, recibio: string, anulado = false, formas?: { forma: string; monto: number }[]): DatosRecibo {
    const vend = reps.filter((r) => r.vendido && !r.anulado)
    const servs = lineas.filter((l) => !l.anulado)
    const conceptos = [
      ...(servs.length ? servs.map((l) => ({ detalle: l.servicios?.nombre ?? 'Servicio', importe: Number(l.precio), tipo: 'servicio' as const }))
        : o!.tipo === 'venta' ? [] : [{ detalle: o!.servicios?.nombre ?? 'Servicio', importe: Number(o!.precio) - vend.reduce((a, r) => a + r.cantidad * Number(r.precio_unitario), 0), tipo: 'servicio' as const }]),
      ...vend.map((r) => ({ detalle: `${r.productos?.nombre ?? 'Producto'}${r.cantidad !== 1 ? ` × ${r.cantidad}` : ''}`, importe: r.cantidad * Number(r.precio_unitario), tipo: 'producto' as const })),
    ]
    return {
      numero: `${o!.numero}-${n}`, fecha, empresa, logo: logo('principal'), sucursal: nombreSucursal(o!.sucursal_id),
      orden: o!.numero, esVenta: o!.tipo === 'venta', cliente: nombreCliente(o!), whatsapp: o!.clientes?.whatsapp ?? null,
      placa: o!.vehiculos?.placa ?? null, conceptos, total: Number(o!.precio), programa: o!.es_programa ? Number(o!.monto_programa) : 0,
      pagadoAntes, devoluciones: devSaldo, monto, forma: FORMAS[forma] ?? forma, recibio, anulado,
      formas: formas?.map((f) => ({ forma: FORMAS[f.forma] ?? f.forma, monto: f.monto })),
    }
  }
  const pagadoVigente = pagos.filter((p) => !p.anulado).reduce((a, p) => a + Number(p.monto), 0)
  /** Cobros registrados juntos (pago combinado) llevan la misma fecha y hora: un recibo por grupo */
  const gruposPago = pagos.reduce<Pago[][]>((g, p) => {
    const u = g[g.length - 1]
    if (u && u[0].creado === p.creado && u[0].usuario === p.usuario) u.push(p); else g.push([p])
    return g
  }, [])
  const itemsCobro = (cobro?.items ?? []).map((x) => ({ forma: x.forma, monto: Number(x.monto) || 0, cuenta_id: x.cuenta_id }))
  const totalCobro = itemsCobro.reduce((a, x) => a + x.monto, 0)
  const reciboNuevo = () => datosRecibo(totalCobro, itemsCobro[0]?.forma ?? 'efectivo', pagadoVigente, gruposPago.length + 1, new Date(), perfil?.nombre ?? perfil?.email ?? '', false,
    itemsCobro.filter((x) => x.monto > 0))
  function reciboDePago(p: Pago) {
    const gi = gruposPago.findIndex((g) => g.includes(p))
    const g = gruposPago[gi]
    const antes = gruposPago.slice(0, gi).flat().filter((x) => !x.anulado).reduce((a, x) => a + Number(x.monto), 0)
    const monto = g.reduce((a, x) => a + Number(x.monto), 0)
    setVerRecibo(datosRecibo(monto, g[0].forma, antes, gi + 1, new Date(p.creado), p.usuario ? nombres[p.usuario] ?? '' : '', g.every((x) => x.anulado),
      g.map((x) => ({ forma: x.forma, monto: Number(x.monto) }))))
  }
  const FORMAS_ORDEN = ['efectivo', 'qr', 'deposito']
  function agregarForma() {
    if (!cobro || cobro.items.length >= 3) return
    const usadas = cobro.items.map((x) => x.forma)
    const resto = Math.max(Math.round((saldo - totalCobro) * 100) / 100, 0)
    setCobro({ items: [...cobro.items, { forma: FORMAS_ORDEN.find((f) => !usadas.includes(f)) ?? 'efectivo', monto: resto ? String(resto) : '', cuenta_id: '' }] })
  }
  const cambiarItem = (i: number, c: Partial<{ forma: string; monto: string; cuenta_id: string }>) =>
    setCobro((x) => x && { items: x.items.map((it, j) => (j === i ? { ...it, ...c } : it)) })

  /** Sin la factura registrada no se termina el trabajo: lleva al recuadro de la factura */
  function pedirFactura(accion: string) {
    setMsg({ t: 'error', m: `Antes de ${accion} registra la factura: escribe el N° y el monto facturado, o marca "Sin factura" (recuadro "Factura, crédito y devoluciones").` })
    const el = document.getElementById('tarjeta-factura')
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el?.classList.add('resaltar'); setTimeout(() => el?.classList.remove('resaltar'), 2500)
  }

  async function registrarCobro(e: FormEvent) {
    e.preventDefault()
    const conRecibo = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-imprimir') === '1'
    setMsg(null)
    const items = itemsCobro.filter((x) => x.monto > 0)
    if (!items.length) return setMsg({ t: 'error', m: 'Escribe el monto.' })
    if (items.length < itemsCobro.length) return setMsg({ t: 'error', m: 'Cada forma de pago debe tener un monto mayor a 0 (o quítala).' })
    if (totalCobro > saldo + 0.001) return setMsg({ t: 'error', m: `El total del cobro (${bs(totalCobro)}) es mayor al saldo (${bs(saldo)}).` })
    const recibo = reciboNuevo()
    const cuenta = (x: typeof items[number]) => (x.forma === 'deposito' ? x.cuenta_id || null : null)
    const { error } = items.length === 1
      ? await supabase.from('pagos').insert({ orden_id: o!.id, monto: items[0].monto, forma: items[0].forma, cuenta_id: cuenta(items[0]) })
      : await supabase.rpc('registrar_pago_combinado', { p_orden: o!.id, p_items: items.map((x) => ({ forma: x.forma, monto: x.monto, cuenta_id: cuenta(x) })) })
    if (error) {
      if (/registrar_pago_combinado/.test(error.message ?? '') && /function|find/i.test(error.message ?? ''))
        return setMsg({ t: 'error', m: 'Para cobrar con varias formas de pago falta pegar el archivo 12_pago_combinado.sql en Supabase (una sola vez).' })
      return setMsg({ t: 'error', m: mensajeError(error) })
    }
    if (conRecibo) imprimirRecibo(recibo)
    setCobro(null); ok(conRecibo ? 'Cobro registrado. Se abrió la ventana para imprimir el recibo.' : 'Cobro registrado. El recibo se puede imprimir desde "Pagos del cliente".')
  }

  async function agregarServicio(e: FormEvent) {
    e.preventDefault()
    const n = nuevoServ!
    const sv = servicios.find((x) => x.id === n.servicio_id)
    if (sv?.actualiza === 'recalificacion' && !o!.cilindros_ids.length) {
      if (!n.cils.length) return err(new Error('Marca qué cilindro(s) se recalifican'))
      const { error } = await supabase.from('ordenes').update({ cilindros_ids: n.cils }).eq('id', o!.id)
      if (error) return err(error)
    }
    const { error } = await supabase.from('orden_servicios').insert({ orden_id: o!.id, servicio_id: n.servicio_id, precio: Number(n.precio) || 0 })
    if (error) return err(error)   // la ventana sigue abierta para corregir
    setNuevoServ(null)
    ok('Servicio agregado. El total de la orden se recalculó solo.')
  }

  async function guardarLinea(e: FormEvent) {
    e.preventDefault()
    const l = editLinea!
    const { data, error } = await supabase.from(l.tabla).update({ [l.campo]: Number(l.valor) || 0 }).eq('id', l.id).select('id')
    if (error) return err(error)
    if (!data?.length) return err(new Error('No se pudo cambiar el precio: tu usuario no tiene permiso para esta orden.'))
    setEditLinea(null)
    ok('Precio actualizado. El total de la orden se recalculó solo.')
  }

  async function confirmarAnulacion(motivo: string) {
    const a = anular!
    const r = a.tipo === 'orden'
      ? await supabase.from('ordenes').update({ anulado: true, motivo_anulacion: motivo }).eq('id', o!.id)
      : await supabase.from(a.tipo === 'pago' ? 'pagos' : a.tipo === 'servicio' ? 'orden_servicios' : 'orden_repuestos').update({ anulado: true, motivo_anulacion: motivo }).eq('id', a.id)
    setAnular(null)
    r.error ? err(r.error) : ok(a.tipo === 'repuesto' ? 'Repuesto anulado: volvió al stock.' : 'Anulado. Queda en la auditoría.')
  }

  const agregarRepuesto = (vendido: boolean) => async (p: { id: string }, cantidad: number, serie: string, precio: number) => {
    const { error } = await supabase.from('orden_repuestos').insert({
      orden_id: o!.id, producto_id: p.id, cantidad, nro_serie: serie || null, vendido, precio_unitario: vendido ? precio : null,
    })
    if (error) throw error
    ok(vendido ? 'Producto vendido agregado: se descontó del stock y se sumó al precio.' : 'Repuesto agregado: se descontó del stock.')
  }
  const precioProg = (servicioId: string) => {
    const f = o!.fecha_recibido.slice(0, 10)
    return preciosProg.find((p) => p.servicio_id === servicioId && p.vigente_desde <= f)
  }
  const activas = lineas.filter((l) => !l.anulado)
  const vendidos = reps.filter((r) => r.vendido)
  const usados = reps.filter((r) => !r.vendido)

  const avisoListo = o.clientes?.whatsapp && enlaceWhatsapp(o.clientes.whatsapp,
    `Hola ${nombreCliente(o).split(' ')[0]}, le saludamos de GasBol S.R.L. Su vehículo ${o.vehiculos?.placa ?? ''} ya está listo.` +
    (saldo > 0 ? ` El saldo a pagar es ${bs(saldo)}.` : '') + ' Puede pasar a recogerlo.')

  return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/ordenes">← Órdenes de trabajo</Link></p>
      <div className="encabezado">
        <div>
          <h1>{o.tipo === 'venta' ? 'Venta' : 'Orden'} N° {o.numero} <ChipEstado estado={o.estado} anulado={o.anulado} /> {o.es_programa && <span className="chip amarillo">Programa</span>}</h1>
          <p>{o.servicios_texto ?? (o.tipo === 'venta' ? 'Venta de productos' : '—')} · Sucursal {nombreSucursal(o.sucursal_id)} · recibida {fechaHora(o.fecha_recibido)}</p>
        </div>
        {editar && !o.anulado && (
          <div className="acciones" style={{ marginTop: 0 }}>
            {o.estado === 'recibido' && <button onClick={() => estado('en_trabajo', 'Orden en trabajo.')}>Empezar trabajo</button>}
            {(o.estado === 'recibido' || o.estado === 'en_trabajo') && <button onClick={() => faltaFactura ? pedirFactura('marcar el trabajo como terminado') : estado('terminado', 'Orden terminada. Se actualizaron las fechas del vehículo.')}>Marcar terminado</button>}
            {o.estado === 'en_trabajo' && <button className="sec" onClick={() => estado('recibido', 'Volvió a "Recibido".')}>Volver a recibido</button>}
            {o.estado === 'terminado' && o.es_programa && <button onClick={() => estado('enviado_programa', 'Marcada como enviada al programa.')}>Enviar al programa</button>}
            {o.estado === 'terminado' && o.tipo === 'taller' && <button className="sec" onClick={() => estado('en_trabajo', 'Volvió a "En trabajo".')}>Volver a en trabajo</button>}
            {(o.estado === 'cobrado' || o.estado === 'enviado_programa' || (o.estado === 'terminado' && o.credito)) && (
              <button disabled={saldo > 0 && !o.credito} title={saldo > 0 && !o.credito ? 'Primero cobra el saldo (o un socio autoriza crédito)' : ''} onClick={() => o.tipo === 'venta' && faltaFactura ? pedirFactura('entregar') : estado('entregado', saldo > 0 ? `Entregado a crédito: el cliente debe ${bs(saldo)}.` : (o.tipo === 'venta' ? 'Venta entregada.' : 'Vehículo entregado.'))}>Entregar{saldo > 0 && o.credito ? ' a crédito' : ''}</button>
            )}
            {faltaFactura && <span className="chip rojo" title="Registra la factura en el recuadro 'Factura, crédito y devoluciones'">Falta registrar la factura</span>}
            {['terminado', 'cobrado', 'enviado_programa'].includes(o.estado) && avisoListo && o.tipo === 'taller' && (
              <a className="boton sec" href={avisoListo} target="_blank" rel="noreferrer">Avisar "está listo"</a>
            )}
          </div>
        )}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {o.anulado && <Aviso tipo="info">Orden anulada. Motivo: {o.motivo_anulacion}</Aviso>}

      <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(320px,1fr))' }}>
        <div className="tarjeta">
          <h2>Datos</h2>
          <table><tbody>
            {o.tipo === 'taller' && <tr><td>Vehículo</td><td><Link to={`/vehiculos/${o.vehiculo_id}`}><strong>{o.vehiculos?.placa}</strong></Link> {o.vehiculos?.tipo_kit && <span className="ayuda">{o.vehiculos.tipo_kit}</span>}</td></tr>}
            <tr><td>Cliente</td><td>{nombreCliente(o)} {o.clientes?.whatsapp && <span className="ayuda">{o.clientes.whatsapp}</span>}</td></tr>
            {cils.length > 0 && <tr><td>Cilindros a recalificar</td><td>{cils.map((c) => `Cil. ${c.posicion}${c.tamano ? ` (${c.tamano})` : ''}`).join(', ')}</td></tr>}
            {o.tipo === 'taller' && (
              <>
                <tr><td>Técnico</td><td>
                  {editar && !cerrada ? (
                    <select value={o.tecnico_id ?? ''} onChange={(e) => actualizar({ tecnico_id: e.target.value || null }, 'Técnico asignado.')}>
                      <option value="">Sin asignar</option>{personal.filter((p) => p.rol === 'tecnico').map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                  ) : (o.tecnico_id ? nombres[o.tecnico_id] : '—')}
                </td></tr>
                <tr><td>Ayudante</td><td>
                  {editar && !cerrada ? (
                    <select value={o.ayudante_id ?? ''} onChange={(e) => actualizar({ ayudante_id: e.target.value || null }, 'Ayudante asignado.')}>
                      <option value="">Ninguno</option>{personal.filter((p) => p.id !== o.tecnico_id).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                  ) : (o.ayudante_id ? nombres[o.ayudante_id] : '—')}
                </td></tr>
              </>
            )}
            <tr><td>Recepción</td><td>{o.observaciones ?? '—'}</td></tr>
            {o.tipo === 'taller' && <tr><td>Técnico anotó</td><td>{o.obs_tecnico ?? '—'}</td></tr>}
          </tbody></table>
        </div>

        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Precio y saldo</h2>
            {editar && !cerrada && o.tipo === 'taller' && Number(o.pagado) === 0 && (
              <button className="sec chico" onClick={() => actualizar({ es_programa: !o.es_programa }, o.es_programa ? 'Ahora es particular: se pusieron los precios base.' : 'Ahora es del programa: se pusieron los precios del programa.')}>
                {o.es_programa ? 'Pasar a particular' : 'Pasar a programa'}
              </button>
            )}
          </div>
          <table><tbody>
            <tr><td>Total de la orden</td><td className="num">{bs(o.precio)}</td></tr>
            {o.es_programa && <tr><td>Paga el programa</td><td className="num">{bs(o.monto_programa)}</td></tr>}
            <tr><td>A cobrar al cliente</td><td className="num">{bs(Number(o.precio) - (o.es_programa ? Number(o.monto_programa) : 0))}</td></tr>
            {o.tipo === 'taller' && <tr className="desglose"><td>Servicios</td><td className="num">{bs(activas.reduce((a, l) => a + Number(l.precio), 0))}</td></tr>}
            <tr className="desglose"><td>Productos vendidos al cliente</td><td className="num">{bs(vendidos.filter((r) => !r.anulado).reduce((a, r) => a + Number(r.cantidad) * Number(r.precio_unitario), 0))}</td></tr>
            {o.tipo === 'taller' && <tr className="desglose"><td>Repuestos usados en el taller<div className="ayuda">Van dentro del precio del servicio (costo)</div></td><td className="num">{bs(usados.filter((r) => !r.anulado).reduce((a, r) => a + Number(r.cantidad) * Number(r.costo_unitario), 0))}</td></tr>}
            <tr><td>Cobrado</td><td className="num">{bs(o.pagado)}</td></tr>
            {gruposPago.filter((g) => g.some((x) => !x.anulado)).map((g, i) => {
              const v = g.filter((x) => !x.anulado)
              const tipo = v[v.length - 1].tipo
              return <tr key={i} className="desglose"><td>{fechaHora(g[0].creado).split(',')[0]} · {v.map((x) => FORMAS[x.forma]).join(' + ')}<div className="ayuda">{tipo === 'adelanto' ? 'Pago a cuenta' : tipo === 'saldo' ? 'Pago del saldo' : 'Pago total'}</div></td><td className="num">{bs(v.reduce((a, x) => a + Number(x.monto), 0))}</td></tr>
            })}
            {devImporte > 0 && <tr><td>Devoluciones</td><td className="num">− {bs(devImporte)}</td></tr>}
            <tr><td><strong>Saldo del cliente</strong></td><td className="num"><strong style={{ color: saldo > 0 ? 'var(--rojo)' : 'var(--verde)' }}>{bs(saldo)}</strong></td></tr>
            {esSocio && (() => {
              const mo = lineas.filter((l) => !l.anulado).reduce((a, l) => a + Number(l.costo_mo ?? 0), 0)
              const g = Number(o.precio) - devImporte - impuestos - (Number(o.costo_repuestos) - devCosto) - mo
              return <>
                <tr><td className="ayuda">Mano de obra</td><td className="num ayuda">{bs(mo)}</td></tr>
                {impuestos > 0 && <tr><td className="ayuda">Impuestos de la factura (IVA {tasas.iva} % + IT {tasas.it} %)</td><td className="num ayuda">{bs(impuestos)}</td></tr>}
                <tr><td><strong>Ganancia de la orden</strong></td><td className="num"><strong style={{ color: g < 0 ? 'var(--rojo)' : 'var(--verde)' }}>{bs(g)}</strong></td></tr>
              </>
            })()}
          </tbody></table>
          {cobrar && !o.anulado && saldo > 0 && (
            <button style={{ marginTop: 10 }} onClick={() => { setMsg(null); setCobro({ items: [{ forma: 'efectivo', monto: String(saldo), cuenta_id: '' }] }) }}>Registrar pago</button>
          )}
        </div>

        <div className="tarjeta">
          <h2>Avance</h2>
          <table><tbody>
            <tr><td>Recibido</td><td>{fechaHora(o.fecha_recibido)}</td></tr>
            {o.tipo === 'taller' && <tr><td>En trabajo</td><td>{fechaHora(o.fecha_en_trabajo)}</td></tr>}
            <tr><td>Terminado</td><td>{fechaHora(o.fecha_terminado)}</td></tr>
            {o.es_programa && <tr><td>Enviado al programa</td><td>{fechaHora(o.fecha_enviado_programa)}</td></tr>}
            {o.es_programa && cobroProg && <tr><td>Cobro al programa</td><td><span className={'chip ' + (cobroProg.estado === 'pagado' ? 'verde' : cobroProg.estado === 'observado' ? 'rojo' : 'amarillo')}>{({ enviado: 'Enviado, esperando pago', observado: 'Observado', pagado: 'Pagado' } as Record<string, string>)[cobroProg.estado] ?? cobroProg.estado}</span>{cobroProg.fecha_pago && <> el {fecha(cobroProg.fecha_pago)}</>}{cobroProg.observacion && <div className="ayuda">{cobroProg.observacion}</div>}</td></tr>}
            <tr><td>Cobrado</td><td>{fechaHora(o.fecha_cobrado)}</td></tr>
            <tr><td>Entregado</td><td>{fechaHora(o.fecha_entregado)}</td></tr>
          </tbody></table>
        </div>
      </div>

      {o.tipo === 'taller' && (
        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Servicios</h2>
            {editar && !cerrada && <button className="sec chico" onClick={() => { setMsg(null); setNuevoServ({ servicio_id: '', precio: '', cils: [] }) }}>+ Agregar servicio</button>}
          </div>
          <div className="tabla-env">
            <table>
              <thead><tr><th>Servicio</th><th className="num">Precio</th>{o.es_programa && <><th className="num">Paga el programa</th><th className="num">Paga el cliente</th></>}<th></th></tr></thead>
              <tbody>
                {lineas.length === 0 ? <tr><td colSpan={5} className="vacio">Sin servicios.</td></tr> : lineas.map((l) => (
                  <tr key={l.id} className={l.anulado ? 'anulado' : ''} title={l.anulado ? `Anulado: ${l.motivo_anulacion}` : ''}>
                    <td>{l.servicios?.nombre}</td>
                    <td className="num">{bs(l.precio)}</td>
                    {o.es_programa && <><td className="num">{bs(l.monto_programa)}</td><td className="num">{bs(Number(l.precio) - Number(l.monto_programa))}</td></>}
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      {editar && !cerrada && !l.anulado && <>
                        {!o.es_programa && <button className="sec chico" onClick={() => { setMsg(null); setEditLinea({ tabla: 'orden_servicios', id: l.id, campo: 'precio', valor: String(l.precio), titulo: `Precio de ${l.servicios?.nombre}` }) }}>Precio</button>}{' '}
                        {activas.length > 1 && <button className="sec chico" onClick={() => setAnular({ tipo: 'servicio', id: l.id })}>Anular</button>}
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {o.es_programa && <p className="ayuda">Precios del programa vigentes al {fechaHora(o.fecha_recibido).split(',')[0]} (Configuración → Precios del programa). No se cambian a mano.</p>}
        </div>
      )}

      <div className="tarjeta">
        <div className="encabezado" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Productos vendidos al cliente</h2>
        </div>
        <div className="tabla-env" style={{ marginBottom: 10 }}>
          <table>
            <thead><tr><th>Producto</th><th className="num">Cantidad</th><th>N° de serie</th><th className="num">Precio unit.</th><th className="num">Total</th><th></th></tr></thead>
            <tbody>
              {vendidos.length === 0 ? <tr><td colSpan={6} className="vacio">Sin productos vendidos.</td></tr> : vendidos.map((r) => (
                <tr key={r.id} className={r.anulado ? 'anulado' : ''} title={r.anulado ? `Anulado: ${r.motivo_anulacion}` : ''}>
                  <td>{r.productos?.nombre} <span className="ayuda">{r.productos?.codigo}</span></td>
                  <td className="num">{Number(r.cantidad)}</td>
                  <td>{r.nro_serie ?? '—'}</td>
                  <td className="num">{bs(r.precio_unitario)}</td>
                  <td className="num">{bs(Number(r.cantidad) * Number(r.precio_unitario))}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{editar && !r.anulado && !cerrada && <>
                    <button className="sec chico" onClick={() => { setMsg(null); setEditLinea({ tabla: 'orden_repuestos', id: r.id, campo: 'precio_unitario', valor: String(r.precio_unitario), titulo: `Precio de ${r.productos?.nombre}` }) }}>Precio</button>{' '}
                    <button className="sec chico" onClick={() => setAnular({ tipo: 'repuesto', id: r.id })}>Anular</button>
                  </>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {editar && !cerrada && vendidos.some((r) => !r.anulado) && <p className="ayuda" style={{ marginTop: 0 }}>Con "Precio" cambias el precio de un producto ya cargado; el total de la orden se recalcula solo.</p>}
        {editar && !cerrada && <div id="agregar-vendido"><AgregarRepuesto sucursalId={o.sucursal_id} conPrecio titulo={vendidos.some((r) => !r.anulado) ? 'Agregar otro producto vendido' : 'Agregar producto vendido'} onAgregar={agregarRepuesto(true)} /></div>}
      </div>

      {o.tipo === 'taller' && (
        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Repuestos usados en el taller</h2>
          </div>
          <p className="ayuda" style={{ marginTop: 0 }}>Van dentro del precio del servicio: no se cobran aparte, pero descuentan stock y cuentan como costo. El costo sale del inventario (costo promedio de compra), por eso no se cambia a mano. Si un repuesto se le cobra al cliente, cárgalo arriba en "Productos vendidos al cliente" con su precio.</p>
          <div className="tabla-env" style={{ marginBottom: 10 }}>
            <table>
              <thead><tr><th>Producto</th><th className="num">Cantidad</th><th>N° de serie</th><th className="num">Costo</th><th>Cargado</th><th></th></tr></thead>
              <tbody>
                {usados.length === 0 ? <tr><td colSpan={6} className="vacio">Sin repuestos.</td></tr> : usados.map((r) => (
                  <tr key={r.id} className={r.anulado ? 'anulado' : ''} title={r.anulado ? `Anulado: ${r.motivo_anulacion}` : ''}>
                    <td>{r.productos?.nombre} <span className="ayuda">{r.productos?.codigo}</span></td>
                    <td className="num">{Number(r.cantidad)}</td>
                    <td>{r.nro_serie ?? '—'}</td>
                    <td className="num">{bs(Number(r.cantidad) * Number(r.costo_unitario))}</td>
                    <td>{fechaHora(r.creado)}</td>
                    <td>{editar && !r.anulado && (!cerrada || esSocio) && !o.anulado && <button className="sec chico" onClick={() => setAnular({ tipo: 'repuesto', id: r.id })}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editar && !cerrada && <div id="agregar-usado"><AgregarRepuesto sucursalId={o.sucursal_id} titulo={usados.some((r) => !r.anulado) ? 'Agregar otro repuesto usado' : 'Agregar repuesto usado'} onAgregar={agregarRepuesto(false)} /></div>}
        </div>
      )}

      <FinanzasOrden o={o} saldo={saldo} devs={devs} impuestos={impuestos} reps={reps} onListo={ok} onError={err} />

      <div className="tarjeta">
        <h2>Pagos del cliente</h2>
        <div className="tabla-env">
          <table>
            <thead><tr><th>Fecha</th><th>Forma</th><th>Tipo</th><th className="num">Monto</th><th>Recibió</th><th></th></tr></thead>
            <tbody>
              {pagos.length === 0 ? <tr><td colSpan={6} className="vacio">Sin cobros todavía.</td></tr> : pagos.map((p) => (
                <tr key={p.id} className={p.anulado ? 'anulado' : ''} title={p.anulado ? `Anulado: ${p.motivo_anulacion}` : ''}>
                  <td>{fechaHora(p.creado)}</td><td>{FORMAS[p.forma]}</td><td>{TIPOS_PAGO[p.tipo]}</td>
                  <td className="num">{bs(p.monto)}</td><td>{p.usuario ? nombres[p.usuario] : '—'}</td>
                  <td><div className="botones-fila">
                    <button className="sec chico" onClick={() => reciboDePago(p)}>Recibo</button>
                    {esSocio && !p.anulado && o.estado !== 'entregado' && <button className="sec chico" onClick={() => setAnular({ tipo: 'pago', id: p.id })}>Anular</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {esSocio && !o.anulado && o.estado !== 'entregado' && (
        <div className="tarjeta">
          <h2>Anular orden (solo socios)</h2>
          <p className="ayuda">Si tiene cobros, primero anula los cobros. Los repuestos vuelven al stock.</p>
          <button className="peligro" onClick={() => setAnular({ tipo: 'orden' })}>Anular orden</button>
        </div>
      )}

      {cobro && (
        <Modal ancho titulo={`Registrar pago · orden N° ${o.numero}`} onCerrar={() => setCobro(null)}>
          <form onSubmit={registrarCobro} className="cobro-con-recibo">
            <div>
              {msg?.t === 'error' && <Aviso tipo="error">{msg.m}</Aviso>}
              <div className="formas-pago">
                {cobro.items.map((it, i) => (
                  <div key={i} className="forma-pago">
                    <div className="campo"><label>{cobro.items.length > 1 ? `Forma ${i + 1}` : 'Forma de pago'}</label>
                      <select value={it.forma} onChange={(e) => cambiarItem(i, { forma: e.target.value })}>
                        <option value="efectivo">Efectivo</option><option value="qr">QR</option><option value="deposito">Depósito</option>
                      </select>
                    </div>
                    <div className="campo"><label>Monto (Bs)</label><input type="number" step="0.01" min="0.01" required value={it.monto} onChange={(e) => cambiarItem(i, { monto: e.target.value })} /></div>
                    {cobro.items.length > 1 && <button type="button" className="sec chico quitar-forma" onClick={() => setCobro({ items: cobro.items.filter((_, j) => j !== i) })}>Quitar</button>}
                    {it.forma === 'qr' && <div className="ayuda ancho">Entra a la cuenta QR de la sucursal.</div>}
                    {it.forma === 'deposito' && <div className="ancho"><ElegirCuenta valor={it.cuenta_id} cambiar={(id) => cambiarItem(i, { cuenta_id: id })} sucursalId={o.sucursal_id} /></div>}
                  </div>
                ))}
              </div>
              {cobro.items.length < 3 && <button type="button" className="sec chico" onClick={agregarForma}>+ Agregar otra forma de pago</button>}
              <table className="resumen-cobro"><tbody>
                <tr><td>Saldo de la orden</td><td className="num">{bs(saldo)}</td></tr>
                <tr><td><strong>Total de este cobro</strong></td><td className="num"><strong>{bs(totalCobro)}</strong></td></tr>
                <tr><td>Queda debiendo</td><td className="num" style={{ color: totalCobro > saldo + 0.001 ? 'var(--rojo)' : undefined }}>{totalCobro > saldo + 0.001 ? `Pasa el saldo por ${bs(totalCobro - saldo)}` : bs(Math.max(saldo - totalCobro, 0))}</td></tr>
              </tbody></table>
              <p className="ayuda">Si paga menos que el saldo, queda como pago a cuenta (adelanto). Puedes combinar hasta tres formas: por ejemplo, una parte en efectivo y otra por QR.</p>
              <div className="acciones">
                <button data-imprimir="1">Registrar e imprimir recibo</button>
                <button className="sec" data-imprimir="0">Solo registrar</button>
                <button type="button" className="sec" onClick={() => setCobro(null)}>Cancelar</button>
              </div>
              <p className="ayuda">El recibo se imprime en la impresora que elijas (también se puede guardar como PDF). Se puede volver a imprimir desde "Pagos del cliente".</p>
            </div>
            <div className="recibo-previa">
              <div className="titulo-previa">Vista previa del recibo</div>
              <style>{CSS_RECIBO}</style>
              <div dangerouslySetInnerHTML={{ __html: htmlRecibo(reciboNuevo()) }} />
            </div>
          </form>
        </Modal>
      )}
      {verRecibo && (
        <Modal titulo={`Recibo N° ${verRecibo.numero}`} onCerrar={() => setVerRecibo(null)}>
          <style>{CSS_RECIBO}</style>
          <div className="recibo-previa solo" dangerouslySetInnerHTML={{ __html: htmlRecibo(verRecibo) }} />
          <div className="acciones">
            <button onClick={() => imprimirRecibo(verRecibo)}>Imprimir recibo</button>
            <button className="sec" onClick={() => setVerRecibo(null)}>Cerrar</button>
          </div>
        </Modal>
      )}
      {nuevoServ && (() => {
        const sv = servicios.find((x) => x.id === nuevoServ.servicio_id)
        const pp = sv && o.es_programa ? precioProg(sv.id) : undefined
        const pideCils = sv?.actualiza === 'recalificacion' && !o.cilindros_ids.length
        return (
          <Modal titulo="Agregar servicio" onCerrar={() => setNuevoServ(null)}>
            <form onSubmit={agregarServicio}>
              {msg?.t === 'error' && <Aviso tipo="error">{msg.m}</Aviso>}
              <div className="campos">
                <div className="campo"><label>Servicio *</label>
                  <select required value={nuevoServ.servicio_id} onChange={(e) => {
                    const x = servicios.find((y) => y.id === e.target.value)
                    setNuevoServ({ ...nuevoServ, servicio_id: e.target.value, precio: x && Number(x.precio_base) > 0 ? String(x.precio_base) : '' })
                  }}>
                    <option value="">Elegir…</option>
                    {servicios.filter((x) => !activas.some((l) => l.servicio_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                  </select>
                </div>
                {o.es_programa ? (
                  <div className="campo"><label>Precio del programa</label>
                    <input disabled value={pp ? `${bs(pp.precio_total)} (programa ${bs(pp.paga_programa)})` : sv ? 'Sin precio del programa' : ''} />
                  </div>
                ) : (
                  <div className="campo"><label>Precio (Bs) *</label><input type="number" step="0.01" min="0" required value={nuevoServ.precio} onChange={(e) => setNuevoServ({ ...nuevoServ, precio: e.target.value })} /></div>
                )}
              </div>
              {pideCils && (
                <div style={{ marginTop: 10 }}>
                  <label>¿Qué cilindro(s) se recalifican? *</label>
                  {cilsVeh.length === 0 && <p className="ayuda" style={{ color: 'var(--amarillo)' }}>Este vehículo no tiene cilindros registrados. Regístralos primero en la ficha del vehículo (Clientes y vehículos).</p>}
                  {cilsVeh.map((c) => (
                    <label key={c.id} style={{ fontWeight: 400, display: 'flex', gap: 8, margin: '6px 0' }}>
                      <input type="checkbox" style={{ width: 18 }} checked={nuevoServ.cils.includes(c.id)}
                        onChange={(e) => setNuevoServ({ ...nuevoServ, cils: e.target.checked ? [...nuevoServ.cils, c.id] : nuevoServ.cils.filter((x) => x !== c.id) })} />
                      Cilindro {c.posicion} {c.tamano && `(${c.tamano})`}
                    </label>
                  ))}
                </div>
              )}
              <div className="acciones"><button>Agregar</button><button type="button" className="sec" onClick={() => setNuevoServ(null)}>Cancelar</button></div>
            </form>
          </Modal>
        )
      })()}
      {editLinea && (
        <Modal titulo={editLinea.titulo} onCerrar={() => setEditLinea(null)}>
          <form onSubmit={guardarLinea}>
            {msg?.t === 'error' && <Aviso tipo="error">{msg.m}</Aviso>}
            <div className="campo"><label>Precio (Bs)</label><input type="number" step="0.01" min="0" required autoFocus value={editLinea.valor} onChange={(e) => setEditLinea({ ...editLinea, valor: e.target.value })} /></div>
            <p className="ayuda">El total de la orden se recalcula solo. El cambio queda en la auditoría.</p>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setEditLinea(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {anular && (
        <ModalMotivo
          titulo={anular.tipo === 'orden' ? `Anular orden N° ${o.numero}` : anular.tipo === 'pago' ? 'Anular cobro' : anular.tipo === 'servicio' ? 'Anular servicio' : 'Anular producto'}
          ayuda={anular.tipo === 'repuesto' ? 'El producto vuelve al stock. Queda registrado con tu nombre, la fecha y la hora.' : undefined}
          onConfirmar={confirmarAnulacion} onCerrar={() => setAnular(null)} />
      )}
    </>
  )
}
