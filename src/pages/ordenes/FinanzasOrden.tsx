import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { mensajeError, bs, fecha, hoyISO } from '../../lib/formato'
import { subirComprobante } from '../../lib/archivos'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import type { Orden, Repuesto } from '../../types'

export interface DevolucionOrden {
  id: string; numero: number; fecha: string; forma: string; monto: number; motivo: string; anulado: boolean; motivo_anulacion: string | null
  devolucion_items: { producto_id: string | null; detalle: string | null; cantidad: number; importe: number; costo_unitario: number; reingresa: boolean; productos: { nombre: string } | null }[]
}
const FORMA: Record<string, string> = { saldo: 'Se rebajó de lo que debe', efectivo: 'Efectivo de la caja', qr: 'QR de la sucursal', cuenta: 'Cuenta del banco', ninguna: 'Sin dinero (cambio)' }

/** Factura, venta a crédito y devoluciones de una orden */
export default function FinanzasOrden({ o, saldo, devs, impuestos, reps, onListo, onError }: {
  o: Orden; saldo: number; devs: DevolucionOrden[]; impuestos: number; reps: Repuesto[]
  onListo: (m: string) => void; onError: (e: unknown) => void
}) {
  const { puede, esSocio } = useAuth()
  const operar = puede('caja', 'editar') || puede('finanzas', 'editar')
  const registrarFac = operar || puede('ordenes', 'editar')
  const autorizar = esSocio || puede('finanzas', 'editar')
  const [fac, setFac] = useState<{ con: boolean; nro: string; monto: string } | null>(null)
  const [errFac, setErrFac] = useState('')
  const [cred, setCred] = useState<string | null>(null)
  const [dev, setDev] = useState(false)
  const [anular, setAnular] = useState<DevolucionOrden | null>(null)
  if (o.anulado) return null
  const terminada = !['recibido', 'en_trabajo'].includes(o.estado)

  async function guardarFactura(e: FormEvent) {
    e.preventDefault()
    setErrFac('')
    const f = fac!
    if (f.con && !f.nro.trim()) return setErrFac('Escribe el N° de factura.')
    if (f.con && !(Number(f.monto) > 0)) return setErrFac('Escribe el monto facturado (mayor a 0).')
    const { error } = await supabase.rpc('registrar_factura_orden', { p_orden: o.id, p_con_factura: f.con, p_nro: f.con ? f.nro.trim() : null, p_monto: f.con ? Number(f.monto) : null })
    if (error) {
      if (/registrar_factura_orden/.test(error.message ?? '')) return setErrFac('Falta pegar el archivo 13_factura_orden.sql en Supabase (una sola vez).')
      return setErrFac(mensajeError(error))
    }
    setFac(null); onListo(f.con ? `Factura N° ${f.nro.trim()} registrada por ${bs(Number(f.monto))}.` : 'Registrada como "Sin factura".')
  }
  const sugerido = Math.max(Number(o.precio) - devs.filter((d) => !d.anulado).reduce((a, d) => a + d.devolucion_items.reduce((b, i) => b + Number(i.importe || 0), 0), 0), 0)
  const abrirFactura = (con: boolean) => { setErrFac(''); setFac({ con, nro: o.nro_factura ?? '', monto: o.con_factura && o.monto_facturado ? String(o.monto_facturado) : String(sugerido) }) }
  async function guardarCredito(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.rpc('dar_credito', { p_orden: o.id, p_vence: cred, p_quitar: false })
    if (error) return onError(error)
    setCred(null); onListo('Venta a crédito autorizada: se puede entregar con saldo.')
  }
  async function quitarCredito() {
    const { error } = await supabase.rpc('dar_credito', { p_orden: o.id, p_vence: null, p_quitar: true })
    error ? onError(error) : onListo('Se quitó el crédito.')
  }
  async function confirmarAnular(motivo: string) {
    const { error } = await supabase.rpc('anular_devolucion', { p_id: anular!.id, p_motivo: motivo })
    if (error) return onError(error)
    setAnular(null); onListo('Devolución anulada.')
  }

  const registrada = o.factura_registrada !== false

  return (
    <div className="tarjeta" id="tarjeta-factura">
      <h2>Factura, crédito y devoluciones</h2>
      <table><tbody>
        <tr className={!registrada ? 'fila-pendiente' : ''}><td>Factura</td>
          <td>{!registrada ? <><span className="chip rojo">Falta registrar</span> <span className="ayuda">Elige si lleva factura. Sin este paso el trabajo no se puede marcar como terminado.</span></>
            : o.con_factura ? <><strong>N° {o.nro_factura}</strong> <span className="ayuda">impuestos incluidos (IVA + IT): {bs(impuestos)}</span></> : <span>Sin factura</span>}</td>
          <td style={{ textAlign: 'right' }}>{registrarFac && o.estado !== 'entregado' && (!registrada
            ? <div className="botones-fila sin-salto" style={{ justifyContent: 'flex-end' }}><button className="chico" onClick={() => abrirFactura(true)}>Con factura</button><button className="sec chico" onClick={() => abrirFactura(false)}>Sin factura</button></div>
            : <button className="sec chico" onClick={() => abrirFactura(!!o.con_factura)}>Cambiar</button>)}</td></tr>
        <tr><td>Monto facturado</td>
          <td>{registrada ? <strong>{bs(o.con_factura ? Number(o.monto_facturado ?? sugerido) : 0)}</strong> : <span className="ayuda">—</span>}
            {registrada && o.con_factura && Math.abs(Number(o.monto_facturado ?? sugerido) - Number(o.precio)) > 0.009 && <span className="ayuda"> (total de la orden {bs(o.precio)})</span>}</td><td></td></tr>
        <tr><td>Crédito</td><td>{o.credito ? <><span className="chip amarillo">A crédito</span> paga hasta el <strong>{fecha(o.credito_vence)}</strong></> : <span className="ayuda">Al contado (no se entrega con saldo)</span>}</td>
          <td style={{ textAlign: 'right' }}>{autorizar && o.estado !== 'entregado' && (o.credito ? <button className="sec chico" onClick={quitarCredito}>Quitar crédito</button> : <button className="sec chico" onClick={() => setCred('')}>Autorizar crédito</button>)}</td></tr>
      </tbody></table>

      <h3 style={{ margin: '14px 0 6px' }}>Devoluciones</h3>
      {devs.length === 0 ? <p className="ayuda" style={{ marginTop: 0 }}>Sin devoluciones.</p> : (
        <div className="tabla-env"><table>
          <thead><tr><th>N°</th><th>Fecha</th><th>Qué se devolvió</th><th>Dinero</th><th className="num">Monto</th><th></th></tr></thead>
          <tbody>{devs.map((d) => (
            <tr key={d.id} className={d.anulado ? 'anulado' : ''} title={d.anulado ? `Anulada: ${d.motivo_anulacion}` : ''}>
              <td>{d.numero}</td><td>{fecha(d.fecha)}</td>
              <td>{d.devolucion_items.map((i) => (i.productos?.nombre ?? i.detalle) + (i.cantidad > 0 ? ` × ${Number(i.cantidad)}` : '') + (i.reingresa ? ' (vuelve a stock)' : '')).join(', ')}<div className="ayuda">{d.motivo}</div></td>
              <td>{FORMA[d.forma] ?? d.forma}</td><td className="num">{bs(d.devolucion_items.reduce((a, i) => a + Number(i.importe), 0))}</td>
              <td>{autorizar && !d.anulado && <button className="sec chico" onClick={() => setAnular(d)}>Anular</button>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {operar && terminada && <button className="sec" style={{ marginTop: 8 }} onClick={() => setDev(true)}>Registrar devolución</button>}
      {!terminada && <p className="ayuda">Mientras la orden no esté terminada, si el cliente no quiere algo, quítalo de la orden.</p>}

      {fac !== null && (
        <Modal titulo={`Factura · orden N° ${o.numero}`} onCerrar={() => setFac(null)}>
          <form onSubmit={guardarFactura}>
            {errFac && <p className="aviso error">{errFac}</p>}
            <div className="pestanas" style={{ marginBottom: 12 }}>
              <button type="button" className={fac.con ? 'activa' : ''} onClick={() => setFac({ ...fac, con: true })}>Con factura</button>
              <button type="button" className={!fac.con ? 'activa' : ''} onClick={() => setFac({ ...fac, con: false })}>Sin factura</button>
            </div>
            {fac.con ? <>
              <div className="campos">
                <div className="campo"><label>N° de factura *</label><input required autoFocus value={fac.nro} onChange={(e) => setFac({ ...fac, nro: e.target.value })} /></div>
                <div className="campo"><label>Monto facturado (Bs) *</label><input type="number" step="0.01" min="0.01" required value={fac.monto} onChange={(e) => setFac({ ...fac, monto: e.target.value })} />
                  <div className="ayuda">Escribe lo que dice la factura. Total de la orden: {bs(o.precio)}.</div></div>
              </div>
              <p className="ayuda">El IVA y el IT se calculan sobre el monto facturado ({bs(Math.round((Number(fac.monto) || 0) * 16) / 100)} aprox. con las tasas de Configuración).</p>
            </> : <p className="ayuda">La orden queda registrada sin factura: monto facturado Bs 0 y sin impuestos.</p>}
            <div className="acciones"><button>{fac.con ? 'Guardar factura' : 'Guardar como "Sin factura"'}</button><button type="button" className="sec" onClick={() => setFac(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {cred !== null && (
        <Modal titulo={`Venta a crédito · orden N° ${o.numero}`} onCerrar={() => setCred(null)}>
          <form onSubmit={guardarCredito}>
            <p style={{ marginTop: 0 }}>Saldo actual del cliente: <strong>{bs(saldo)}</strong>. Con crédito se puede entregar sin cobrar todo; el saldo queda en <strong>Cuentas por cobrar</strong>.</p>
            <div className="campo"><label>Paga hasta el *</label><input type="date" required min={hoyISO()} value={cred} onChange={(e) => setCred(e.target.value)} /></div>
            <div className="acciones"><button>Autorizar</button><button type="button" className="sec" onClick={() => setCred(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {dev && <DevolverCliente o={o} saldo={saldo} reps={reps} devs={devs} onCerrar={() => setDev(false)} onListo={(m) => { setDev(false); onListo(m) }} onError={onError} />}
      {anular && <ModalMotivo titulo={`Anular devolución N° ${anular.numero}`} onConfirmar={confirmarAnular} onCerrar={() => setAnular(null)} />}
    </div>
  )
}

function DevolverCliente({ o, saldo, reps, devs, onCerrar, onListo, onError }: {
  o: Orden; saldo: number; reps: Repuesto[]; devs: DevolucionOrden[]; onCerrar: () => void; onListo: (m: string) => void; onError: (e: unknown) => void
}) {
  const { esSocio } = useAuth()
  // productos vendidos agrupados
  const vendidos = Object.values(reps.filter((r) => r.vendido && !r.anulado).reduce<Record<string, { producto_id: string; nombre: string; cantidad: number; precio: number }>>((a, r) => {
    const x = a[r.producto_id] ?? { producto_id: r.producto_id, nombre: r.productos?.nombre ?? 'Producto', cantidad: 0, precio: 0 }
    x.precio = (x.precio * x.cantidad + Number(r.precio_unitario) * Number(r.cantidad)) / (x.cantidad + Number(r.cantidad)); x.cantidad += Number(r.cantidad)
    a[r.producto_id] = x; return a
  }, {}))
  const yaDev = (pid: string) => devs.filter((d) => !d.anulado).reduce((a, d) => a + d.devolucion_items.filter((i) => i.producto_id === pid).reduce((b, i) => b + Number(i.cantidad), 0), 0)
  const [cant, setCant] = useState<Record<string, string>>({})
  const [vuelve, setVuelve] = useState<Record<string, boolean>>({})
  const [series, setSeries] = useState<Record<string, string>>({})
  const [serv, setServ] = useState('')
  const [motivo, setMotivo] = useState('')
  const [forma, setForma] = useState(saldo > 0 ? 'saldo' : 'efectivo')
  const [cuenta, setCuenta] = useState('')
  const [cuentas, setCuentas] = useState<{ id: string; nombre: string; activa: boolean }[]>([])
  const [foto, setFoto] = useState<File | null>(null)
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => { if (esSocio) supabase.rpc('cuentas_con_saldo').then(({ data }) => setCuentas(((data as typeof cuentas) ?? []).filter((c) => c.activa))) }, [esSocio])
  const total = vendidos.reduce((a, v) => a + (Number(cant[v.producto_id]) || 0) * v.precio, 0) + (Number(serv) || 0)

  async function guardar(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      const items: Record<string, unknown>[] = vendidos.filter((v) => Number(cant[v.producto_id]) > 0).map((v) => ({
        producto_id: v.producto_id, cantidad: Number(cant[v.producto_id]), reingresa: vuelve[v.producto_id] ?? true,
        series: (series[v.producto_id] ?? '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean) }))
      if (Number(serv) > 0) items.push({ detalle: 'Servicio', importe: Number(serv) })
      if (!items.length) throw new Error('Indica qué se devuelve')
      if ((forma === 'efectivo' || forma === 'qr') && !foto) throw new Error('Sube la foto del recibo firmado por el cliente')
      const comprobante = foto ? await subirComprobante('caja', foto) : null
      const { error } = await supabase.rpc('registrar_devolucion_cliente', { p: { orden_id: o.id, motivo, forma, cuenta_id: forma === 'cuenta' ? cuenta : null, comprobante, items } })
      if (error) throw error
      onListo('Devolución registrada.')
    } catch (er) { onError(er) } finally { setOcupado(false) }
  }
  return (
    <Modal titulo={`Devolución del cliente · orden N° ${o.numero}`} onCerrar={onCerrar}>
      <form onSubmit={guardar}>
        {vendidos.length > 0 && (
          <table><thead><tr><th>Producto vendido</th><th className="num">Precio c/u</th><th className="num">Devuelve</th><th>¿Vuelve al stock?</th></tr></thead>
            <tbody>{vendidos.map((v) => {
              const libre = v.cantidad - yaDev(v.producto_id)
              return (
                <tr key={v.producto_id}><td>{v.nombre}<div className="ayuda">vendido {v.cantidad} · disponible para devolver {libre}</div>
                  {Number(cant[v.producto_id]) > 0 && (vuelve[v.producto_id] ?? true) && <input style={{ marginTop: 4 }} placeholder="Series (solo cilindros o equipos con serie)" value={series[v.producto_id] ?? ''} onChange={(e) => setSeries({ ...series, [v.producto_id]: e.target.value })} />}</td>
                  <td className="num">{bs(v.precio)}</td>
                  <td className="num"><input type="number" min="0" max={libre} step="1" style={{ width: 70 }} value={cant[v.producto_id] ?? ''} onChange={(e) => setCant({ ...cant, [v.producto_id]: e.target.value })} /></td>
                  <td><label style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 'auto' }} checked={vuelve[v.producto_id] ?? true} onChange={(e) => setVuelve({ ...vuelve, [v.producto_id]: e.target.checked })} /> Sí, está en buen estado</label></td></tr>
              )
            })}</tbody></table>
        )}
        <div className="campos">
          <div className="campo"><label>Devolución por servicios (Bs)</label><input type="number" min="0" step="0.01" value={serv} onChange={(e) => setServ(e.target.value)} /><div className="ayuda">Si se devuelve dinero por un trabajo.</div></div>
          <div className="campo ancho"><label>Motivo *</label><input required value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
          <div className="campo"><label>¿Cómo se devuelve el dinero? *</label>
            <select value={forma} onChange={(e) => setForma(e.target.value)}>
              {saldo > 0 && <option value="saldo">Se rebaja de lo que debe ({bs(saldo)})</option>}
              <option value="efectivo">Efectivo de la caja</option><option value="qr">QR de la sucursal</option>
              {esSocio && <option value="cuenta">Desde una cuenta del banco</option>}
              <option value="ninguna">Sin dinero (solo cambio de producto)</option>
            </select></div>
          {forma === 'cuenta' && <div className="campo"><label>Cuenta *</label><select required value={cuenta} onChange={(e) => setCuenta(e.target.value)}><option value="">Elegir…</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>}
          {(forma === 'efectivo' || forma === 'qr' || forma === 'cuenta') && <div className="campo"><label>Recibo firmado por el cliente {forma !== 'cuenta' && '*'}</label><input type="file" accept="image/*,application/pdf" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></div>}
        </div>
        <p style={{ fontWeight: 700 }}>Total devuelto: {bs(total)}</p>
        <div className="acciones"><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar devolución'}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}
