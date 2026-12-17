import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fecha, hoyISO, mensajeError } from '../../lib/formato'
import { subirComprobante, verComprobante } from '../../lib/archivos'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import type { CobroPrograma, FacturaPrograma, ResumenPrograma } from '../../types'
import Icono from '../../components/Icono'

type Pestana = 'cobrar' | 'enviar' | 'facturas' | 'pagos'
interface PorEnviar { orden_id: string; numero: number; sucursal: string; placa: string | null; cliente: string | null; servicios: string | null; monto: number; terminado: string }
interface PagoProg { id: string; fecha: string; monto: number; referencia: string | null; comprobante: string | null; anulado: boolean; motivo_anulacion: string | null; cuentas: { nombre: string } | null }
interface CuentaSaldo { id: string; nombre: string; tipo: string; saldo: number; activa: boolean }

interface PrecioVigente { servicio_id: string; precio_total: number; paga_programa: number; vigente_desde: string; servicios: { nombre: string } | null }
const ChipFactura = ({ e }: { e: FacturaPrograma['estado'] }) =>
  e === 'pagada' ? <span className="chip verde">Pagada</span>
    : e === 'parcial' ? <span className="chip amarillo">Pago parcial</span>
      : e === 'anulada' ? <span className="chip">Anulada</span>
        : <span className="chip rojo">Pendiente de pago</span>

const ChipEstadoProg = ({ e, dias }: { e: string; dias: number }) =>
  e === 'pagado' ? <span className="chip verde">Pagado</span>
    : e === 'observado' ? <span className="chip rojo">Observado</span>
      : <span className={'chip ' + (dias > 30 ? 'rojo' : 'amarillo')}>Enviado</span>

export default function Programa() {
  const { esSocio, puede, sucursales, perfil, nombreSucursal } = useAuth()
  const editar = puede('programa', 'editar')
  const nav = useNavigate()
  const [facturas, setFacturas] = useState<FacturaPrograma[]>([])
  const [nuevaFac, setNuevaFac] = useState<{ numero: string; fecha: string; monto: string; montoTocado: boolean; observaciones: string; cobros: Record<string, boolean> } | null>(null)
  const [fotoFac, setFotoFac] = useState<File | null>(null)
  const [anularFac, setAnularFac] = useState<FacturaPrograma | null>(null)
  const [precios, setPrecios] = useState<PrecioVigente[] | null>(null)
  const [facPago, setFacPago] = useState<FacturaPrograma | null>(null)
  const [p, setP] = useState<Pestana>('cobrar')
  const [suc, setSuc] = useState('')
  const [lista, setLista] = useState<CobroPrograma[] | null>(null)
  const [porEnviar, setPorEnviar] = useState<PorEnviar[]>([])
  const [pagos, setPagos] = useState<PagoProg[]>([])
  const [res, setRes] = useState<ResumenPrograma | null>(null)
  const [sel, setSel] = useState<Record<string, boolean>>({})
  const [selEnv, setSelEnv] = useState<Record<string, boolean>>({})
  const [fechaEnv, setFechaEnv] = useState(hoyISO())
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [obs, setObs] = useState<{ c: CobroPrograma; estado: 'observado' | 'enviado'; nota: string; fecha: string } | null>(null)
  const [docs, setDocs] = useState<CobroPrograma | null>(null)
  const [pago, setPago] = useState<{ cuenta_id: string; fecha: string; referencia: string; montos: Record<string, string> } | null>(null)
  const [foto, setFoto] = useState<File | null>(null)
  const [cuentas, setCuentas] = useState<CuentaSaldo[]>([])
  const [anular, setAnular] = useState<PagoProg | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [verPagados, setVerPagados] = useState(false)
  const sucursal = esSocio ? suc || null : perfil?.sucursal_id ?? null
  const ok = (m: string) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }

  const cargar = useCallback(async () => {
    const [a, b, c, f] = await Promise.all([
      supabase.rpc('programa_lista', { p_sucursal: sucursal }),
      supabase.rpc('programa_por_enviar', { p_sucursal: sucursal }),
      supabase.rpc('resumen_programa', { p_sucursal: sucursal }),
      supabase.rpc('programa_facturas_lista', { p_sucursal: sucursal }),
    ])
    setFacturas((f.data as FacturaPrograma[]) ?? [])
    if (a.error) err(a.error)
    setLista((a.data as CobroPrograma[]) ?? []); setPorEnviar((b.data as PorEnviar[]) ?? []); setRes(c.data as ResumenPrograma)
    setSel({}); setSelEnv({})
    if (esSocio) {
      const { data } = await supabase.from('programa_pagos').select('*, cuentas(nombre)').order('fecha', { ascending: false }).limit(100)
      setPagos((data as unknown as PagoProg[]) ?? [])
    }
  }, [sucursal, esSocio])
  useEffect(() => { cargar() }, [cargar])

  const porCobrar = (lista ?? []).filter((c) => c.estado !== 'pagado')
  const pagados = (lista ?? []).filter((c) => c.estado === 'pagado')
  const elegidos = porCobrar.filter((c) => sel[c.id])
  const vigentes = facturas.filter((f) => !f.anulado)
  const facturaDe = (cobroId: string) => vigentes.find((f) => f.cobros.includes(cobroId))
  const sinFactura = porCobrar.filter((c) => !facturaDe(c.id))
  const pendientesFac = vigentes.filter((f) => f.estado !== 'pagada')

  async function enviar() {
    const ids = porEnviar.filter((o) => selEnv[o.orden_id]).map((o) => o.orden_id)
    if (!ids.length) return err(new Error('Marca las órdenes que se enviaron'))
    setOcupado(true)
    const { data, error } = await supabase.rpc('programa_enviar', { p_ordenes: ids, p_fecha: fechaEnv })
    setOcupado(false)
    if (error) return err(error)
    ok(`${data} orden(es) marcadas como enviadas al programa.`); cargar(); setP('cobrar')
  }
  async function guardarObs(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.rpc('programa_marcar', { p_cobro: obs!.c.id, p_estado: obs!.estado, p_nota: obs!.nota, p_fecha: obs!.fecha })
    if (error) return err(error)
    setObs(null); ok(obs!.estado === 'observado' ? 'Anotado como observado.' : 'Anotado como reenviado.'); cargar()
  }
  async function subirDocs(files: FileList | null) {
    if (!files?.length || !docs) return
    setOcupado(true)
    try {
      const rutas: string[] = []
      for (const f of Array.from(files)) rutas.push(await subirComprobante('programa', f))
      const { error } = await supabase.rpc('programa_documentos', { p_cobro: docs.id, p_rutas: rutas })
      if (error) throw error
      setDocs({ ...docs, documentos: [...docs.documentos, ...rutas] }); ok('Documentos guardados.'); cargar()
    } catch (e) { err(e) } finally { setOcupado(false) }
  }
  async function abrirPago(lista: CobroPrograma[] = elegidos, fac: FacturaPrograma | null = null) {
    const { data } = await supabase.rpc('cuentas_con_saldo')
    const cs = ((data as CuentaSaldo[]) ?? []).filter((c) => c.activa)
    setCuentas(cs); setFoto(null); setFacPago(fac)
    setSel(Object.fromEntries(lista.map((c) => [c.id, true])))
    setPago({ cuenta_id: cs.find((c) => c.tipo === 'programa')?.id ?? '', fecha: hoyISO(), referencia: '', montos: Object.fromEntries(lista.map((c) => [c.id, String(c.monto)])) })
  }
  async function abrirPrecios() {
    if (esSocio) return nav('/admin/configuracion?p=programa')
    const { data, error } = await supabase.from('precios_programa').select('servicio_id, precio_total, paga_programa, vigente_desde, servicios(nombre)').lte('vigente_desde', hoyISO()).order('vigente_desde', { ascending: false })
    if (error) return err(error)
    const vistos = new Set<string>()
    setPrecios(((data as unknown as PrecioVigente[]) ?? []).filter((x) => !vistos.has(x.servicio_id) && vistos.add(x.servicio_id)))
  }
  function abrirFactura() {
    const pre = Object.fromEntries(sinFactura.filter((c) => sel[c.id]).map((c) => [c.id, true]))
    setFotoFac(null)
    setNuevaFac({ numero: '', fecha: hoyISO(), monto: '', montoTocado: false, observaciones: '', cobros: pre })
    setP('facturas')
  }
  const sumaFac = nuevaFac ? sinFactura.filter((c) => nuevaFac.cobros[c.id]).reduce((a, c) => a + Number(c.monto), 0) : 0
  const montoFac = nuevaFac ? (nuevaFac.montoTocado ? nuevaFac.monto : sumaFac ? String(sumaFac) : '') : ''
  async function guardarFactura(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      const cobros = Object.keys(nuevaFac!.cobros).filter((k) => nuevaFac!.cobros[k])
      if (!cobros.length) throw new Error('Marca las órdenes que van en esta factura')
      const comprobante = fotoFac ? await subirComprobante('programa', fotoFac) : null
      const { error } = await supabase.rpc('registrar_factura_programa', { p: {
        numero: nuevaFac!.numero, fecha: nuevaFac!.fecha, monto: Number(montoFac), observaciones: nuevaFac!.observaciones, comprobante, cobros } })
      if (error) throw error
      setNuevaFac(null); ok(`Factura N° ${nuevaFac!.numero} registrada.`); cargar()
    } catch (er) { err(er) } finally { setOcupado(false) }
  }
  async function confirmarAnularFac(motivo: string) {
    const { error } = await supabase.rpc('anular_factura_programa', { p_factura: anularFac!.id, p_motivo: motivo })
    if (error) return err(error)
    setAnularFac(null); ok('Factura anulada: sus órdenes quedaron libres para otra factura.'); cargar()
  }
  async function guardarPago(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      const comprobante = foto ? await subirComprobante('programa', foto) : null
      const { error } = await supabase.rpc('registrar_pago_programa', { p: {
        fecha: pago!.fecha, cuenta_id: pago!.cuenta_id, referencia: pago!.referencia, comprobante,
        items: elegidos.map((c) => ({ cobro_id: c.id, monto: Number(pago!.montos[c.id]) })) } })
      if (error) throw error
      setPago(null); ok('Pago del programa registrado. Las órdenes quedaron cobradas y el dinero entró a la cuenta.'); cargar()
    } catch (er) { err(er) } finally { setOcupado(false) }
  }
  async function confirmarAnular(motivo: string) {
    const { error } = await supabase.rpc('anular_pago_programa', { p_pago: anular!.id, p_motivo: motivo })
    if (error) return err(error)
    setAnular(null); ok('Pago anulado: las órdenes volvieron a "por cobrar".'); cargar()
  }
  const abrir = (r: string) => verComprobante(r).catch(err)
  const totalPago = pago ? elegidos.reduce((a, c) => a + (Number(pago.montos[c.id]) || 0), 0) : 0

  return (
    <>
      <div className="encabezado">
        <div><h1>Programa del gobierno</h1><p>Lo que debe el programa, desde el envío hasta el pago · {esSocio ? (suc ? nombreSucursal(suc) : 'las dos sucursales') : `Sucursal ${nombreSucursal(perfil?.sucursal_id ?? null)}`}</p></div>
        {esSocio && (
          <select value={suc} onChange={(e) => setSuc(e.target.value)} style={{ width: 'auto', fontWeight: 700 }} aria-label="Sucursal">
            <option value="">Las dos sucursales</option>
            {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        )}
      </div>
      <div className="acciones-programa">
        <button type="button" className="sec" onClick={abrirPrecios}><Icono n="lista" />Precios de los servicios</button>
        <button type="button" className="sec" onClick={() => setP('facturas')}><Icono n="pdf" />Facturas al gobierno{pendientesFac.length ? <span className="chip rojo">{pendientesFac.length}</span> : null}</button>
        {esSocio && <button type="button" className="sec" onClick={() => setP('pagos')}><Icono n="dinero" />Pagos recibidos</button>}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      {res && (
        <div className="grilla" style={{ marginBottom: 16 }}>
          <div className="indicador" style={{ border: '2px solid var(--rojo)' }}><div className="etq">Por cobrar al programa</div><div className="valor">{bs(res.por_cobrar)}</div><div className="ayuda">{res.ordenes} orden(es){res.observadas ? ` · ${res.observadas} observada(s)` : ''}</div></div>
          <div className="indicador"><div className="etq">Días promedio esperando</div><div className="valor">{res.dias_promedio}</div><div className="ayuda" style={{ color: res.mas_30 ? 'var(--rojo)' : undefined }}>{res.mas_30} con más de 30 días</div></div>
          <div className="indicador"><div className="etq">Terminadas sin enviar</div><div className="valor">{res.por_enviar}</div><div className="ayuda">{bs(res.por_enviar_monto)}</div></div>
          <div className="indicador"><div className="etq">Pagado este mes</div><div className="valor" style={{ color: 'var(--verde)' }}>{bs(res.pagado_mes)}</div></div>
        </div>
      )}

      <div className="pestanas">
        <button className={p === 'cobrar' ? 'activa' : ''} onClick={() => setP('cobrar')}>Por cobrar ({porCobrar.length})</button>
        <button className={p === 'enviar' ? 'activa' : ''} onClick={() => setP('enviar')}>Listas para enviar ({porEnviar.length})</button>
        <button className={p === 'facturas' ? 'activa' : ''} onClick={() => setP('facturas')}>Facturas al gobierno ({vigentes.length})</button>
        {esSocio && <button className={p === 'pagos' ? 'activa' : ''} onClick={() => setP('pagos')}>Pagos recibidos</button>}
      </div>

      {p === 'cobrar' && (
        <div className="tarjeta">
          {(esSocio || editar) && (
            <div className="acciones" style={{ marginTop: 0, marginBottom: 10, alignItems: 'center' }}>
              {editar && <button type="button" className="sec" disabled={!elegidos.some((c) => !facturaDe(c.id))} onClick={abrirFactura}>Registrar factura{elegidos.some((c) => !facturaDe(c.id)) ? ` (${elegidos.filter((c) => !facturaDe(c.id)).length})` : ''}</button>}
              {esSocio && <button disabled={!elegidos.length} onClick={() => abrirPago()}>Registrar pago del programa{elegidos.length ? ` (${elegidos.length} · ${bs(elegidos.reduce((a, c) => a + Number(c.monto), 0))})` : ''}</button>}
              <span className="ayuda">Marca las órdenes que van en una factura o que vinieron en un pago (una transferencia puede pagar varias).</span>
            </div>
          )}
          {!lista ? <div className="cargando">Cargando…</div> : porCobrar.length === 0 ? <p className="ayuda">El programa no debe nada. 👍</p> : (
            <div className="tabla-env"><table>
              <thead><tr>{(esSocio || editar) && <th></th>}<th>Orden</th><th>Placa / cliente</th><th>Servicios</th>{!suc && esSocio && <th>Sucursal</th>}<th>Enviada</th><th className="num">Días</th><th className="num">Monto</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                {porCobrar.map((c) => (
                  <tr key={c.id}>
                    {(esSocio || editar) && <td><input type="checkbox" style={{ width: 'auto' }} checked={!!sel[c.id]} onChange={(e) => setSel({ ...sel, [c.id]: e.target.checked })} aria-label={`Elegir orden ${c.numero}`} /></td>}
                    <td><Link to={`/ordenes/${c.orden_id}`}>N° {c.numero}</Link></td>
                    <td><strong>{c.placa}</strong> {c.cliente}</td><td>{c.servicios}</td>{!suc && esSocio && <td>{c.sucursal}</td>}
                    <td>{fecha(c.fecha_envio)}</td>
                    <td className="num" style={{ fontWeight: 700, color: c.dias > 30 ? 'var(--rojo)' : undefined }}>{c.dias}</td>
                    <td className="num">{bs(c.monto)}</td>
                    <td><ChipEstadoProg e={c.estado} dias={c.dias} />{c.observacion && <div className="ayuda">{c.observacion}</div>}
                      {facturaDe(c.id) ? <div className="ayuda">Factura N° {facturaDe(c.id)!.numero_factura}</div> : <div className="ayuda" style={{ color: 'var(--amarillo)' }}>Sin factura</div>}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="sec chico" onClick={() => setDocs(c)}>Documentos ({c.documentos.length})</button>{' '}
                      {editar && (c.estado === 'enviado'
                        ? <button className="sec chico" onClick={() => setObs({ c, estado: 'observado', nota: '', fecha: hoyISO() })}>Observado</button>
                        : <button className="sec chico" onClick={() => setObs({ c, estado: 'enviado', nota: '', fecha: hoyISO() })}>Reenviado</button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          <p className="ayuda">Días = días desde que se envió. En rojo, más de 30 días esperando. Una orden del programa pasa a "cobrada" solo cuando se registra aquí el pago del programa.</p>
          <button className="sec chico" onClick={() => setVerPagados(!verPagados)}>{verPagados ? 'Ocultar pagadas' : `Ver pagadas (${pagados.length})`}</button>
          {verPagados && (
            <div className="tabla-env" style={{ marginTop: 10 }}><table>
              <thead><tr><th>Orden</th><th>Placa / cliente</th><th>Enviada</th><th>Pagada</th><th className="num">Días</th><th className="num">Monto</th><th className="num">Pagado</th></tr></thead>
              <tbody>{pagados.map((c) => (
                <tr key={c.id}><td><Link to={`/ordenes/${c.orden_id}`}>N° {c.numero}</Link></td><td><strong>{c.placa}</strong> {c.cliente}</td><td>{fecha(c.fecha_envio)}</td><td>{fecha(c.fecha_pago)}</td>
                  <td className="num">{c.dias}</td><td className="num">{bs(c.monto)}</td>
                  <td className="num" style={{ color: Number(c.monto_pagado) < Number(c.monto) ? 'var(--rojo)' : undefined }}>{bs(c.monto_pagado ?? 0)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      )}

      {p === 'enviar' && (
        <div className="tarjeta">
          <p className="ayuda" style={{ marginTop: 0 }}>Órdenes del programa terminadas que todavía no se mandaron. Marca las que se enviaron, pon la fecha del envío y guarda: pasan a "Por cobrar".</p>
          {porEnviar.length === 0 ? <p className="ayuda">No hay órdenes pendientes de envío.</p> : <>
            <div className="tabla-env"><table>
              <thead><tr><th></th><th>Orden</th><th>Placa / cliente</th><th>Servicios</th><th>Sucursal</th><th>Terminada</th><th className="num">Paga el programa</th></tr></thead>
              <tbody>{porEnviar.map((o) => (
                <tr key={o.orden_id}>
                  <td><input type="checkbox" style={{ width: 'auto' }} disabled={!editar} checked={!!selEnv[o.orden_id]} onChange={(e) => setSelEnv({ ...selEnv, [o.orden_id]: e.target.checked })} aria-label={`Elegir orden ${o.numero}`} /></td>
                  <td><Link to={`/ordenes/${o.orden_id}`}>N° {o.numero}</Link></td><td><strong>{o.placa}</strong> {o.cliente}</td><td>{o.servicios}</td><td>{o.sucursal}</td><td>{fecha(o.terminado?.slice(0, 10))}</td><td className="num">{bs(o.monto)}</td>
                </tr>
              ))}</tbody>
            </table></div>
            {editar && (
              <div className="acciones" style={{ alignItems: 'center' }}>
                <label style={{ margin: 0, fontWeight: 700 }}>Fecha del envío</label>
                <input type="date" max={hoyISO()} value={fechaEnv} onChange={(e) => setFechaEnv(e.target.value)} style={{ width: 'auto' }} />
                <button disabled={ocupado} onClick={enviar}>Marcar como enviadas</button>
              </div>
            )}
          </>}
        </div>
      )}

      {p === 'facturas' && (
        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 10 }}>
            <p className="ayuda" style={{ margin: 0, maxWidth: 640 }}>Facturas entregadas al programa: N° de factura, fecha, monto y las órdenes que cubre. Cuando el programa paga esas órdenes, la factura pasa sola a "Pagada".</p>
            {editar && <button type="button" onClick={abrirFactura} disabled={!sinFactura.length} title={sinFactura.length ? '' : 'Todas las órdenes por cobrar ya tienen factura'}>+ Registrar factura</button>}
          </div>
          {vigentes.length > 0 && (
            <div className="grilla" style={{ marginBottom: 12 }}>
              <div className="indicador"><div className="etq">Facturado pendiente de pago</div><div className="valor" style={{ color: 'var(--rojo)' }}>{bs(pendientesFac.reduce((a, f) => a + Number(f.monto) - Number(f.cobrado), 0))}</div><div className="ayuda">{pendientesFac.length} factura(s)</div></div>
              <div className="indicador"><div className="etq">Órdenes por cobrar sin factura</div><div className="valor">{sinFactura.length}</div><div className="ayuda">{bs(sinFactura.reduce((a, c) => a + Number(c.monto), 0))}</div></div>
            </div>
          )}
          <div className="tabla-env"><table>
            <thead><tr><th>N° factura</th><th>Fecha</th>{!suc && esSocio && <th>Sucursal</th>}<th>Órdenes</th><th className="num">Monto</th><th className="num">Cobrado</th><th className="num">Días</th><th>Estado</th><th></th></tr></thead>
            <tbody>
              {facturas.length === 0 && <tr><td colSpan={9} className="ayuda">Todavía no hay facturas registradas.</td></tr>}
              {facturas.map((f) => (
                <tr key={f.id} className={f.anulado ? 'anulado' : ''}>
                  <td><strong>{f.numero_factura}</strong>{f.observaciones && <div className="ayuda">{f.observaciones}</div>}{f.anulado && <div className="ayuda">Anulada: {f.motivo_anulacion}</div>}</td>
                  <td>{fecha(f.fecha)}</td>{!suc && esSocio && <td>{f.sucursal}</td>}
                  <td>{f.ordenes_texto ?? '—'}{f.ordenes > 0 && Math.abs(Number(f.ordenes_monto) - Number(f.monto)) > 0.009 && <div className="ayuda" style={{ color: 'var(--amarillo)' }}>Las órdenes suman {bs(f.ordenes_monto)}</div>}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{bs(f.monto)}</td>
                  <td className="num" style={{ color: Number(f.cobrado) ? 'var(--verde)' : undefined }}>{bs(f.cobrado)}</td>
                  <td className="num" style={{ color: f.estado !== 'pagada' && !f.anulado && f.dias > 30 ? 'var(--rojo)' : undefined, fontWeight: 700 }}>{f.anulado ? '—' : f.dias}</td>
                  <td><ChipFactura e={f.estado} />{f.fecha_ultimo_pago && f.estado === 'pagada' && <div className="ayuda">{fecha(f.fecha_ultimo_pago)}</div>}</td>
                  <td><div className="botones-fila">
                    {f.comprobante && <button className="sec chico" onClick={() => abrir(f.comprobante!)}>Ver factura</button>}
                    {esSocio && !f.anulado && f.estado !== 'pagada' && <button className="chico" onClick={() => abrirPago(porCobrar.filter((c) => f.cobros.includes(c.id)), f)}>Registrar pago</button>}
                    {editar && !f.anulado && Number(f.cobrado) === 0 && <button className="sec chico" onClick={() => setAnularFac(f)}>Anular</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="ayuda">Días = días desde la fecha de la factura hasta el pago (o hasta hoy si todavía no pagan). En rojo, más de 30 días.</p>
        </div>
      )}

      {p === 'pagos' && esSocio && (
        <div className="tarjeta">
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Cuenta</th><th>Referencia</th><th>Facturas</th><th className="num">Monto</th><th></th></tr></thead>
            <tbody>
              {pagos.length === 0 && <tr><td colSpan={6} className="ayuda">Todavía no hay pagos del programa registrados.</td></tr>}
              {pagos.map((x) => (
                <tr key={x.id} className={x.anulado ? 'anulado' : ''}>
                  <td>{fecha(x.fecha)}</td><td>{x.cuentas?.nombre}</td><td>{x.referencia ?? '—'}{x.anulado && <div className="ayuda">Anulado: {x.motivo_anulacion}</div>}</td>
                  <td>{facturas.filter((f) => f.pagos.includes(x.id)).map((f) => f.numero_factura).join(', ') || '—'}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{bs(x.monto)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {x.comprobante && <button className="sec chico" onClick={() => abrir(x.comprobante!)}>Comprobante</button>}{' '}
                    {!x.anulado && <button className="sec chico" onClick={() => setAnular(x)}>Anular</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {obs && (
        <Modal titulo={`${obs.estado === 'observado' ? 'Observado por el programa' : 'Reenviado al programa'} · orden N° ${obs.c.numero}`} onCerrar={() => setObs(null)}>
          <form onSubmit={guardarObs}>
            <div className="campos">
              <div className="campo"><label>Fecha *</label><input type="date" required max={hoyISO()} value={obs.fecha} onChange={(e) => setObs({ ...obs, fecha: e.target.value })} /></div>
              <div className="campo ancho"><label>{obs.estado === 'observado' ? '¿Qué observó el programa? *' : 'Nota (qué se corrigió)'}</label>
                <textarea rows={3} required={obs.estado === 'observado'} value={obs.nota} onChange={(e) => setObs({ ...obs, nota: e.target.value })} placeholder={obs.estado === 'observado' ? 'Ej: falta foto de la placa del cilindro' : ''} /></div>
            </div>
            {obs.estado === 'enviado' && <p className="ayuda">Los días de espera se cuentan desde esta nueva fecha.</p>}
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setObs(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}

      {docs && (
        <Modal titulo={`Documentos · orden N° ${docs.numero}`} onCerrar={() => setDocs(null)}>
          <p className="ayuda" style={{ marginTop: 0 }}>Fotos o PDF de lo que se mandó al programa (formulario, fotos del cilindro, factura…).</p>
          {docs.documentos.length === 0 ? <p className="ayuda">Sin documentos.</p> : (
            <ul style={{ paddingLeft: 18 }}>{docs.documentos.map((d, i) => <li key={d}><a href="#" onClick={(e) => { e.preventDefault(); abrir(d) }}>Documento {i + 1}</a></li>)}</ul>
          )}
          {editar && <div className="campo"><label>Agregar documentos</label><input type="file" multiple accept="image/*,application/pdf" disabled={ocupado} onChange={(e) => subirDocs(e.target.files)} /></div>}
          <div className="acciones"><button className="sec" onClick={() => setDocs(null)}>Cerrar</button></div>
        </Modal>
      )}

      {pago && (
        <Modal titulo={facPago ? `Registrar pago · factura N° ${facPago.numero_factura}` : 'Registrar pago del programa'} onCerrar={() => setPago(null)}>
          <form onSubmit={guardarPago}>
            <div className="campos">
              <div className="campo"><label>Fecha en que llegó el pago *</label><input type="date" required max={hoyISO()} value={pago.fecha} onChange={(e) => setPago({ ...pago, fecha: e.target.value })} /></div>
              <div className="campo"><label>Cuenta donde entró *</label>
                <select required value={pago.cuenta_id} onChange={(e) => setPago({ ...pago, cuenta_id: e.target.value })}>
                  <option value="">Elegir…</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select></div>
              <div className="campo"><label>N° de transferencia</label><input value={pago.referencia} onChange={(e) => setPago({ ...pago, referencia: e.target.value })} /></div>
              <div className="campo"><label>Comprobante</label><input type="file" accept="image/*,application/pdf" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></div>
            </div>
            <table style={{ margin: '10px 0' }}><thead><tr><th>Orden</th><th className="num">Debía</th><th className="num">Pagó</th></tr></thead>
              <tbody>{elegidos.map((c) => (
                <tr key={c.id}><td>N° {c.numero} · {c.placa}</td><td className="num">{bs(c.monto)}</td>
                  <td className="num"><input type="number" step="0.01" min="0.01" max={c.monto} required style={{ width: 110 }} value={pago.montos[c.id]} onChange={(e) => setPago({ ...pago, montos: { ...pago.montos, [c.id]: e.target.value } })} /></td></tr>
              ))}</tbody>
              <tfoot><tr style={{ fontWeight: 700 }}><td>Total que entra a la cuenta</td><td></td><td className="num">{bs(totalPago)}</td></tr></tfoot>
            </table>
            <p className="ayuda">Si el programa pagó menos de lo que debía, pon el monto real: la diferencia queda a la vista en las órdenes pagadas.</p>
            <div className="acciones"><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar pago'}</button><button type="button" className="sec" onClick={() => setPago(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {nuevaFac && (
        <Modal titulo="Registrar factura entregada al programa" onCerrar={() => setNuevaFac(null)}>
          <form onSubmit={guardarFactura}>
            <div className="campos">
              <div className="campo"><label>N° de factura *</label><input required value={nuevaFac.numero} onChange={(e) => setNuevaFac({ ...nuevaFac, numero: e.target.value })} placeholder="Ej: 1520" /></div>
              <div className="campo"><label>Fecha de la factura *</label><input type="date" required max={hoyISO()} value={nuevaFac.fecha} onChange={(e) => setNuevaFac({ ...nuevaFac, fecha: e.target.value })} /></div>
              <div className="campo"><label>Monto (Bs) *</label><input type="number" step="0.01" min="0.01" required value={montoFac} onChange={(e) => setNuevaFac({ ...nuevaFac, monto: e.target.value, montoTocado: true })} /></div>
              <div className="campo"><label>Foto o PDF de la factura</label><input type="file" accept="image/*,application/pdf" onChange={(e) => setFotoFac(e.target.files?.[0] ?? null)} /></div>
              <div className="campo ancho"><label>Observaciones</label><input value={nuevaFac.observaciones} onChange={(e) => setNuevaFac({ ...nuevaFac, observaciones: e.target.value })} /></div>
            </div>
            <h3 style={{ margin: '14px 0 6px' }}>Órdenes que van en esta factura *</h3>
            {sinFactura.length === 0 ? <p className="ayuda">Todas las órdenes por cobrar ya tienen factura.</p> : (
              <div className="tabla-env" style={{ maxHeight: 300, overflow: 'auto' }}><table>
                <thead><tr><th></th><th>Orden</th><th>Placa / cliente</th>{!suc && esSocio && <th>Sucursal</th>}<th>Enviada</th><th className="num">Paga el programa</th></tr></thead>
                <tbody>{sinFactura.map((c) => (
                  <tr key={c.id} className="clic" onClick={() => setNuevaFac({ ...nuevaFac, cobros: { ...nuevaFac.cobros, [c.id]: !nuevaFac.cobros[c.id] } })}>
                    <td><input type="checkbox" style={{ width: 'auto' }} checked={!!nuevaFac.cobros[c.id]} readOnly aria-label={`Orden ${c.numero}`} /></td>
                    <td>N° {c.numero}</td><td><strong>{c.placa}</strong> {c.cliente}</td>{!suc && esSocio && <td>{c.sucursal}</td>}<td>{fecha(c.fecha_envio)}</td><td className="num">{bs(c.monto)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
            <p className="ayuda">Órdenes marcadas: suman <strong>{bs(sumaFac)}</strong>.{nuevaFac.montoTocado && Math.abs(Number(montoFac) - sumaFac) > 0.009 && sumaFac > 0 && <span style={{ color: 'var(--amarillo)' }}> El monto de la factura es distinto a lo que suman las órdenes.</span>}</p>
            <div className="acciones"><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar factura'}</button><button type="button" className="sec" onClick={() => setNuevaFac(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {precios && (
        <Modal titulo="Precios vigentes del programa" onCerrar={() => setPrecios(null)}>
          {precios.length === 0 ? <p className="ayuda">Todavía no hay precios del programa cargados.</p> : (
            <div className="tabla-env"><table>
              <thead><tr><th>Servicio</th><th className="num">Precio total</th><th className="num">Paga el programa</th><th className="num">Paga el cliente</th><th>Desde</th></tr></thead>
              <tbody>{precios.map((x) => (
                <tr key={x.servicio_id}><td><strong>{x.servicios?.nombre}</strong></td><td className="num">{bs(x.precio_total)}</td><td className="num">{bs(x.paga_programa)}</td><td className="num">{bs(Number(x.precio_total) - Number(x.paga_programa))}</td><td>{fecha(x.vigente_desde)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          <p className="ayuda">Solo los socios cambian estos precios (Configuración → Precios del programa).</p>
          <div className="acciones"><button className="sec" onClick={() => setPrecios(null)}>Cerrar</button></div>
        </Modal>
      )}
      {anularFac && <ModalMotivo titulo={`Anular factura N° ${anularFac.numero_factura}`} onConfirmar={confirmarAnularFac} onCerrar={() => setAnularFac(null)} />}
      {anular && <ModalMotivo titulo="Anular pago del programa" onConfirmar={confirmarAnular} onCerrar={() => setAnular(null)} />}
    </>
  )
}
