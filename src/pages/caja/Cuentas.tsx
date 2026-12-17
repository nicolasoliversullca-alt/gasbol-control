import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fechaHora, hoyISO, mensajeError } from '../../lib/formato'
import { TIPOS_CUENTA, type CuentaSaldo } from '../../types'
import Modal from '../../components/Modal'

interface Mov { fecha: string; creado: string; tipo: string; detalle: string; entrada: number; salida: number; ref_id: string; anulado: boolean }
type TipoMov = 'transferencia' | 'retiro' | 'ingreso'

/** Saldos de las cuentas del banco y sus movimientos. El socio ve todas; la sucursal, solo su cuenta QR. */
export default function Cuentas({ onMsg }: { onMsg: (m: { t: 'ok' | 'error'; m: string }) => void }) {
  const { esSocio } = useAuth()
  const [cuentas, setCuentas] = useState<CuentaSaldo[]>([])
  const [sel, setSel] = useState<string>('')
  const [movs, setMovs] = useState<Mov[]>([])
  const [desde, setDesde] = useState(() => { const d = new Date(hoyISO() + 'T00:00:00'); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10) })
  const [nuevo, setNuevo] = useState<{ tipo: TipoMov; origen: string; destino: string; monto: string; concepto: string } | null>(null)

  const cargar = useCallback(async () => {
    const { data } = await supabase.rpc('cuentas_con_saldo')
    const l = (data as CuentaSaldo[]) ?? []
    setCuentas(l)
    setSel((s) => s || l[0]?.id || '')
  }, [])
  useEffect(() => { cargar() }, [cargar])

  useEffect(() => {
    if (!sel) return
    supabase.rpc('detalle_cuenta', { p_cuenta: sel, p_desde: desde, p_hasta: hoyISO() }).then(({ data }) => setMovs((data as Mov[]) ?? []))
  }, [sel, desde, cuentas])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const f = nuevo!
    const { error } = await supabase.from('banco_movimientos').insert({
      tipo: f.tipo, monto: Number(f.monto), concepto: f.concepto.trim(),
      cuenta_origen: f.tipo === 'ingreso' ? null : f.origen || null,
      cuenta_destino: f.tipo === 'retiro' ? null : f.destino || null,
    })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setNuevo(null); onMsg({ t: 'ok', m: 'Movimiento registrado.' }); cargar()
  }

  const total = cuentas.reduce((a, c) => a + Number(c.saldo), 0)
  const cuenta = cuentas.find((c) => c.id === sel)

  return (
    <>
      <div className="encabezado" style={{ marginBottom: 10 }}>
        <p className="ayuda" style={{ margin: 0, maxWidth: 640 }}>
          Los cobros por QR entran solos a la cuenta QR de su sucursal. Los depósitos de clientes y de efectivo van a la cuenta que se elige.
          {esSocio && ' Las transferencias (por ejemplo, pasar utilidades a la cuenta de ahorro) las registra un socio.'}
        </p>
        {esSocio && <button onClick={() => setNuevo({ tipo: 'transferencia', origen: sel, destino: '', monto: '', concepto: '' })}>+ Transferencia / movimiento</button>}
      </div>
      <div className="grilla" style={{ marginBottom: 14 }}>
        {cuentas.map((c) => (
          <button key={c.id} type="button" className="indicador" onClick={() => setSel(c.id)}
            style={{ textAlign: 'left', cursor: 'pointer', borderColor: c.id === sel ? 'var(--rojo)' : undefined, borderWidth: c.id === sel ? 2 : 1, background: '#fff', color: 'inherit', display: 'block', fontWeight: 400 }}>
            <div className="etq">{c.nombre} {!c.activa && '(inactiva)'}</div>
            <div className="valor">{bs(c.saldo)}</div>
            <div className="ayuda">{TIPOS_CUENTA[c.tipo]}{c.banco && ` · ${c.banco}`}</div>
          </button>
        ))}
        {esSocio && cuentas.length > 1 && <div className="indicador" style={{ background: 'var(--negro)', color: '#fff' }}><div className="etq" style={{ color: '#bbb' }}>Total en bancos</div><div className="valor">{bs(total)}</div></div>}
      </div>

      {cuenta && (
        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Movimientos · {cuenta.nombre}</h2>
            <label style={{ fontWeight: 400, display: 'flex', gap: 6, alignItems: 'center' }}>Desde <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} style={{ width: 'auto' }} /></label>
          </div>
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th className="num">Entra</th><th className="num">Sale</th></tr></thead>
            <tbody>{movs.length === 0 ? <tr><td colSpan={5} className="vacio">Sin movimientos en este periodo.</td></tr> : movs.map((m, i) => (
              <tr key={i} className={m.anulado ? 'anulado' : ''}>
                <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(m.creado)}</td><td>{m.tipo}</td><td>{m.detalle}</td>
                <td className="num">{Number(m.entrada) ? bs(m.entrada) : ''}</td><td className="num">{Number(m.salida) ? bs(m.salida) : ''}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <p className="ayuda">Saldo de hoy: <strong>{bs(cuenta.saldo)}</strong>. Se calcula desde el saldo inicial y la fecha de inicio cargados en Configuración → Cuentas bancarias.</p>
        </div>
      )}

      {nuevo && (
        <Modal titulo="Movimiento entre cuentas" onCerrar={() => setNuevo(null)}>
          <form onSubmit={guardar}>
            <div className="pestanas">
              {([['transferencia', 'Transferencia'], ['retiro', 'Retiro / pago'], ['ingreso', 'Ingreso']] as [TipoMov, string][]).map(([t, n]) =>
                <button type="button" key={t} className={nuevo.tipo === t ? 'activa' : ''} onClick={() => setNuevo({ ...nuevo, tipo: t })}>{n}</button>)}
            </div>
            <div className="campos">
              {nuevo.tipo !== 'ingreso' && (
                <div className="campo"><label>Sale de *</label>
                  <select required value={nuevo.origen} onChange={(e) => setNuevo({ ...nuevo, origen: e.target.value })}>
                    <option value="">Elegir…</option>{cuentas.filter((c) => c.activa).map((c) => <option key={c.id} value={c.id}>{c.nombre} ({bs(c.saldo)})</option>)}
                  </select>
                </div>
              )}
              {nuevo.tipo !== 'retiro' && (
                <div className="campo"><label>Entra a *</label>
                  <select required value={nuevo.destino} onChange={(e) => setNuevo({ ...nuevo, destino: e.target.value })}>
                    <option value="">Elegir…</option>{cuentas.filter((c) => c.activa && c.id !== nuevo.origen).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </div>
              )}
              <div className="campo"><label>Monto (Bs) *</label><input type="number" step="0.01" min="0.01" required value={nuevo.monto} onChange={(e) => setNuevo({ ...nuevo, monto: e.target.value })} /></div>
              <div className="campo ancho"><label>Concepto *</label><input required value={nuevo.concepto} onChange={(e) => setNuevo({ ...nuevo, concepto: e.target.value })}
                placeholder={nuevo.tipo === 'transferencia' ? 'Ej: utilidades de noviembre a la cuenta de ahorro' : nuevo.tipo === 'retiro' ? 'Ej: pago a proveedor, comisión del banco' : 'Ej: aporte de socios'} /></div>
            </div>
            <p className="ayuda">No se borra: si hay un error, se anula y queda en la auditoría.</p>
            <div className="acciones"><button>Registrar</button><button type="button" className="sec" onClick={() => setNuevo(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}
