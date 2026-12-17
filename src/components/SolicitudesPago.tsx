/** Pagos a proveedores con aprobación:
 *  la secretaria PIDE el pago → un socio lo APRUEBA (recién ahí sale el dinero) o lo RECHAZA con motivo. */
import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { bs, fecha, hoyISO, mensajeError } from '../lib/formato'
import { subirComprobante, verComprobante } from '../lib/archivos'
import Modal from './Modal'

export interface SolicitudPago {
  id: string; compra_id: string; compra_numero: number; proveedor: string; sucursal: string; monto: number; origen: 'cuenta' | 'caja'
  cuenta_id: string | null; cuenta: string | null; referencia: string | null; comprobante: string | null; nota: string | null
  estado: 'por_aprobar' | 'aprobado' | 'rechazado' | 'retirado'; solicitado_por: string | null; solicitado_id: string | null; creado: string
  revisado_por: string | null; revisado_en: string | null; motivo: string | null; saldo_compra: number
}
interface CuentaSaldo { id: string; nombre: string; saldo: number; activa: boolean }

const ESTADO: Record<SolicitudPago['estado'], [string, string]> = {
  por_aprobar: ['Por aprobar', 'amarillo'], aprobado: ['Aprobado y pagado', 'verde'], rechazado: ['Rechazado', 'rojo'], retirado: ['Retirado', ''],
}
const ORIGEN = { cuenta: 'Cuenta del banco', caja: 'Caja de la sucursal' }

/** La secretaria pide el pago de una compra aprobada */
export function PedirPago({ compra, libre, onCerrar, onListo }: {
  compra: { id: string; numero: number; proveedor: string }; libre: number; onCerrar: () => void; onListo: (m: string) => void
}) {
  const [f, setF] = useState({ monto: String(libre), origen: 'cuenta' as 'cuenta' | 'caja', referencia: '', nota: '' })
  const [foto, setFoto] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  async function guardar(e: FormEvent) {
    e.preventDefault(); setError(''); setGuardando(true)
    try {
      const comprobante = foto ? await subirComprobante('pagos', foto) : null
      const { error } = await supabase.rpc('solicitar_pago_compra', { p: {
        compra_id: compra.id, monto: Number(f.monto), origen: f.origen, referencia: f.referencia.trim() || null, nota: f.nota.trim() || null, comprobante,
      } })
      if (error) throw error
      onListo('Pago pedido. Queda esperando la aprobación de un socio: todavía no salió el dinero.')
    } catch (er) { setError(mensajeError(er)) } finally { setGuardando(false) }
  }
  return (
    <Modal titulo={`Pedir pago · compra N° ${compra.numero} · ${compra.proveedor}`} onCerrar={onCerrar}>
      <form onSubmit={guardar}>
        {error && <div className="aviso error">{error}</div>}
        <p style={{ marginTop: 0 }}>Se puede pedir hasta <strong>{bs(libre)}</strong>. El pago se registra recién cuando un socio lo aprueba.</p>
        <div className="campos">
          <div className="campo"><label>Monto (Bs) *</label><input type="number" step="0.01" min="0.01" max={libre} required value={f.monto} onChange={(e) => setF({ ...f, monto: e.target.value })} /></div>
          <div className="campo"><label>¿De dónde se paga? *</label>
            <select value={f.origen} onChange={(e) => setF({ ...f, origen: e.target.value as 'cuenta' | 'caja' })}>
              <option value="cuenta">De una cuenta del banco (el socio elige cuál)</option>
              <option value="caja">De la caja de la sucursal</option>
            </select></div>
          <div className="campo"><label>N° de factura / referencia</label><input maxLength={100} value={f.referencia} onChange={(e) => setF({ ...f, referencia: e.target.value })} /></div>
          <div className="campo ancho"><label>Nota para el socio</label><input maxLength={500} placeholder="Ej.: el proveedor pide el pago hasta el viernes" value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} /></div>
          <div className="campo ancho"><label>Factura o comprobante (foto o PDF)</label><input type="file" accept="image/*,application/pdf" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></div>
        </div>
        <div className="acciones"><button disabled={guardando}>{guardando ? 'Enviando…' : 'Pedir aprobación del pago'}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}

/** El socio aprueba: confirma de dónde sale el dinero y se registra el pago */
function AprobarPago({ s, onCerrar, onListo }: { s: SolicitudPago; onCerrar: () => void; onListo: (m: string) => void }) {
  const [cuentas, setCuentas] = useState<CuentaSaldo[]>([])
  const [f, setF] = useState({ origen: s.origen, cuenta_id: s.cuenta_id ?? '', fecha: hoyISO(), referencia: s.referencia ?? '' })
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  useEffect(() => { supabase.rpc('cuentas_con_saldo').then(({ data }) => setCuentas(((data as CuentaSaldo[]) ?? []).filter((c) => c.activa))) }, [])
  const cuenta = cuentas.find((c) => c.id === f.cuenta_id)
  async function guardar(e: FormEvent) {
    e.preventDefault(); setError(''); setGuardando(true)
    const { error } = await supabase.rpc('aprobar_pago_compra', { p_solicitud: s.id, p: {
      origen: f.origen, cuenta_id: f.origen === 'cuenta' ? f.cuenta_id || null : null, fecha: f.fecha, referencia: f.referencia.trim() || null,
    } })
    setGuardando(false)
    if (error) return setError(mensajeError(error))
    onListo(`Pago de ${bs(s.monto)} aprobado y registrado.`)
  }
  return (
    <Modal titulo={`Aprobar pago · compra N° ${s.compra_numero} · ${s.proveedor}`} onCerrar={onCerrar}>
      <form onSubmit={guardar}>
        {error && <div className="aviso error">{error}</div>}
        <p style={{ marginTop: 0 }}>Pedido por <strong>{s.solicitado_por ?? '—'}</strong> el {fecha(s.creado.slice(0, 10))}: <strong>{bs(s.monto)}</strong>
          {' '}· falta pagar de la compra {bs(s.saldo_compra)}</p>
        {s.nota && <div className="aviso info">Nota: {s.nota}</div>}
        <div className="campos">
          <div className="campo ancho"><label>¿De dónde sale el dinero? *</label>
            <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={f.origen === 'cuenta'} onChange={() => setF({ ...f, origen: 'cuenta' })} />De una cuenta del banco (baja su saldo)</label>
            <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={f.origen === 'caja'} onChange={() => setF({ ...f, origen: 'caja' })} />De la caja de la sucursal (ya se registró como pago en la caja)</label>
          </div>
          {f.origen === 'cuenta' && (
            <div className="campo"><label>Cuenta *</label>
              <select required value={f.cuenta_id} onChange={(e) => setF({ ...f, cuenta_id: e.target.value })}>
                <option value="">Elegir…</option>
                {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {bs(c.saldo)}</option>)}
              </select>
              {cuenta && s.monto > Number(cuenta.saldo) && <div className="ayuda" style={{ color: 'var(--rojo)' }}>Ojo: la cuenta queda en negativo según la app.</div>}
            </div>
          )}
          <div className="campo"><label>Fecha del pago *</label><input type="date" required max={hoyISO()} value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} /></div>
          <div className="campo"><label>N° de transferencia / factura</label><input maxLength={100} value={f.referencia} onChange={(e) => setF({ ...f, referencia: e.target.value })} /></div>
        </div>
        <div className="acciones"><button disabled={guardando}>{guardando ? 'Guardando…' : `Aprobar y registrar el pago de ${bs(s.monto)}`}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}

function Motivo({ titulo, boton, onCerrar, onConfirmar }: { titulo: string; boton: string; onCerrar: () => void; onConfirmar: (m: string) => Promise<string | null> }) {
  const [m, setM] = useState('')
  const [error, setError] = useState('')
  return (
    <Modal titulo={titulo} onCerrar={onCerrar}>
      <form onSubmit={async (e) => { e.preventDefault(); const r = await onConfirmar(m.trim()); if (r) setError(r) }}>
        {error && <div className="aviso error">{error}</div>}
        <div className="campo"><label>Motivo *</label><input required maxLength={300} value={m} onChange={(e) => setM(e.target.value)} autoFocus /></div>
        <div className="acciones"><button className="rojo">{boton}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}

/** Lista de pagos pedidos: el socio aprueba o rechaza; quien lo pidió puede retirarlo */
export function ListaSolicitudes({ lista, esSocio, miId, soloPendientes, mostrarSucursal, onCambio }: {
  lista: SolicitudPago[]; esSocio: boolean; miId: string | null; soloPendientes: boolean; mostrarSucursal: boolean; onCambio: (m: string) => void
}) {
  const [aprobar, setAprobar] = useState<SolicitudPago | null>(null)
  const [quitar, setQuitar] = useState<SolicitudPago | null>(null)
  const filas = lista.filter((s) => !soloPendientes || s.estado === 'por_aprobar')
  if (!filas.length) return soloPendientes ? null : <p className="ayuda">No hay pagos pedidos en los últimos 60 días.</p>
  return (
    <>
      <div className="tabla-env"><table>
        <thead><tr><th>Compra</th><th>Proveedor</th>{mostrarSucursal && <th>Sucursal</th>}<th className="num">Monto</th><th>De dónde</th><th>Pedido por</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          {filas.map((s) => (
            <tr key={s.id} className={s.estado === 'rechazado' || s.estado === 'retirado' ? 'anulado' : ''}>
              <td>N° {s.compra_numero}<div className="ayuda">{fecha(s.creado.slice(0, 10))}</div></td>
              <td>{s.proveedor}{s.referencia && <div className="ayuda">Ref. {s.referencia}</div>}{s.nota && <div className="ayuda">{s.nota}</div>}</td>
              {mostrarSucursal && <td>{s.sucursal}</td>}
              <td className="num" style={{ fontWeight: 700 }}>{bs(s.monto)}</td>
              <td>{ORIGEN[s.origen]}{s.cuenta && <div className="ayuda">{s.cuenta}</div>}</td>
              <td>{s.solicitado_por ?? '—'}</td>
              <td><span className={'chip ' + ESTADO[s.estado][1]}>{ESTADO[s.estado][0]}</span>
                {s.revisado_por && s.estado !== 'por_aprobar' && <div className="ayuda">{s.revisado_por}{s.revisado_en ? ' · ' + fecha(s.revisado_en.slice(0, 10)) : ''}</div>}
                {s.motivo && <div className="ayuda">{s.motivo}</div>}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {s.comprobante && <><button className="sec chico" onClick={() => verComprobante(s.comprobante!).catch((e) => onCambio('Error: ' + mensajeError(e)))}>Comprobante</button>{' '}</>}
                {esSocio && s.estado === 'por_aprobar' && <><button className="chico" onClick={() => setAprobar(s)}>Aprobar pago</button>{' '}</>}
                {s.estado === 'por_aprobar' && (esSocio || s.solicitado_id === miId) && <button className="sec chico" onClick={() => setQuitar(s)}>{esSocio ? 'Rechazar' : 'Retirar'}</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {/* las ventanas se dibujan sobre toda la página (no dentro de la tarjeta) */}
      {aprobar && createPortal(<AprobarPago s={aprobar} onCerrar={() => setAprobar(null)} onListo={(m) => { setAprobar(null); onCambio(m) }} />, document.body)}
      {quitar && createPortal(<Motivo titulo={`${esSocio ? 'Rechazar' : 'Retirar'} pago de ${bs(quitar.monto)} · compra N° ${quitar.compra_numero}`} boton={esSocio ? 'Rechazar pago' : 'Retirar pedido'}
        onCerrar={() => setQuitar(null)} onConfirmar={async (m) => {
          const { error } = await supabase.rpc('rechazar_pago_compra', { p_solicitud: quitar.id, p_motivo: m })
          if (error) return mensajeError(error)
          setQuitar(null); onCambio(esSocio ? 'Pago rechazado. Quedó guardado con el motivo.' : 'Pedido de pago retirado.'); return null
        }} />, document.body)}
    </>
  )
}
