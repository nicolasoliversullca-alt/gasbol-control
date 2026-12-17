import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { bs, hoyISO, mensajeError } from '../lib/formato'
import { subirComprobante } from '../lib/archivos'
import Modal from './Modal'

interface CuentaSaldo { id: string; nombre: string; tipo: string; saldo: number; activa: boolean }

/** Registrar el pago de una compra o de un gasto fijo (solo socios) */
export default function PagarEgreso({ titulo, saldo, datos, onCerrar, onListo }: {
  titulo: string; saldo: number
  datos: { tipo: 'compra'; compra_id: string } | { tipo: 'gasto_fijo'; gasto_fijo_id: string; mes: string }
  onCerrar: () => void; onListo: (m: string) => void
}) {
  const [cuentas, setCuentas] = useState<CuentaSaldo[]>([])
  const [f, setF] = useState({ fecha: hoyISO(), monto: String(saldo), origen: 'cuenta' as 'cuenta' | 'caja', cuenta_id: '', referencia: '' })
  const [foto, setFoto] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  useEffect(() => {
    supabase.rpc('cuentas_con_saldo').then(({ data }) => setCuentas(((data as CuentaSaldo[]) ?? []).filter((c) => c.activa)))
  }, [])
  const cuenta = cuentas.find((c) => c.id === f.cuenta_id)

  async function guardar(e: FormEvent) {
    e.preventDefault(); setError(''); setGuardando(true)
    try {
      const comprobante = foto ? await subirComprobante('pagos', foto) : null
      const { error } = await supabase.from('pagos_egresos').insert({
        ...datos, fecha: f.fecha, monto: Number(f.monto), origen: f.origen,
        cuenta_id: f.origen === 'cuenta' ? f.cuenta_id || null : null, referencia: f.referencia.trim() || null, comprobante,
      })
      if (error) throw error
      onListo('Pago registrado.')
    } catch (er) { setError(mensajeError(er)) } finally { setGuardando(false) }
  }

  return (
    <Modal titulo={titulo} onCerrar={onCerrar}>
      <form onSubmit={guardar}>
        {error && <div className="aviso error">{error}</div>}
        <p style={{ marginTop: 0 }}>Falta pagar <strong>{bs(saldo)}</strong></p>
        <div className="campos">
          <div className="campo"><label>Monto (Bs) *</label><input type="number" step="0.01" min="0.01" max={saldo} required value={f.monto} onChange={(e) => setF({ ...f, monto: e.target.value })} /></div>
          <div className="campo"><label>Fecha del pago *</label><input type="date" required max={hoyISO()} value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} /></div>
          <div className="campo ancho"><label>¿De dónde salió el dinero? *</label>
            <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={f.origen === 'cuenta'} onChange={() => setF({ ...f, origen: 'cuenta' })} />De una cuenta del banco (baja su saldo)</label>
            <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={f.origen === 'caja'} onChange={() => setF({ ...f, origen: 'caja' })} />Ya se registró como pago en la caja de la sucursal (solo marcar como pagado)</label>
          </div>
          {f.origen === 'cuenta' && (
            <div className="campo"><label>Cuenta *</label>
              <select required value={f.cuenta_id} onChange={(e) => setF({ ...f, cuenta_id: e.target.value })}>
                <option value="">Elegir…</option>
                {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {bs(c.saldo)}</option>)}
              </select>
              {cuenta && Number(f.monto) > Number(cuenta.saldo) && <div className="ayuda" style={{ color: 'var(--rojo)' }}>Ojo: la cuenta queda en negativo según la app.</div>}
            </div>
          )}
          <div className="campo"><label>N° de transferencia / factura</label><input value={f.referencia} onChange={(e) => setF({ ...f, referencia: e.target.value })} /></div>
          <div className="campo ancho"><label>Comprobante (foto o PDF)</label><input type="file" accept="image/*,application/pdf" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></div>
        </div>
        <div className="acciones"><button disabled={guardando}>{guardando ? 'Guardando…' : 'Registrar pago'}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}
