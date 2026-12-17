import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fecha, hoyISO, mensajeError } from '../../lib/formato'
import { subirComprobante, verComprobante } from '../../lib/archivos'
// el PDF se arma con una librería grande: se descarga solo al pulsar el botón
const descargarPdfPlanilla = async (...a: Parameters<typeof import('../../lib/pdfPlanilla').descargarPdfPlanilla>) => (await import('../../lib/pdfPlanilla')).descargarPdfPlanilla(...a)
import { nombreMes } from '../../lib/excel'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import type { Personal as TPersonal } from '../../types'

type Pestana = 'lista' | 'adelantos' | 'liquidacion'
type Msg = { t: 'ok' | 'error'; m: string } | null
interface Adel { id: string; personal_id: string; fecha: string; mes: string; monto: number; origen: string; comprobante: string | null; nota: string | null; anulado: boolean; motivo_anulacion: string | null; caja_movimientos: { anulado: boolean } | null; personal: { nombre: string } | null }
interface Liq { personal_id: string; nombre: string; puesto: string; sucursal: string; sueldo: number; adelantos: number; bonos: number; descuentos: number; a_pagar: number; nota: string | null; estado: 'borrador' | 'pagada'; fecha_pago: string | null; origen: string | null; cuenta: string | null }
interface CuentaSaldo { id: string; nombre: string; saldo: number; activa: boolean }
const ORIGEN: Record<string, string> = { efectivo: 'Efectivo de la caja', qr: 'QR de la sucursal', cuenta: 'Cuenta del banco' }

export default function Personal() {
  const { esSocio, puede, sucursales, perfil, nombreSucursal } = useAuth()
  const editar = puede('personal', 'editar')
  const [p, setP] = useState<Pestana>('lista')
  const [mes, setMes] = useState(hoyISO().slice(0, 7))
  const [lista, setLista] = useState<TPersonal[]>([])
  const [adel, setAdel] = useState<Adel[]>([])
  const [liq, setLiq] = useState<Liq[] | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const [form, setForm] = useState<Partial<TPersonal> & { sueldoTxt?: string } | null>(null)
  const [ver, setVer] = useState<TPersonal | null>(null)
  const [nuevoAd, setNuevoAd] = useState<{ personal_id: string; monto: string; origen: string; cuenta_id: string; nota: string } | null>(null)
  const [foto, setFoto] = useState<File | null>(null)
  const [cuentas, setCuentas] = useState<CuentaSaldo[]>([])
  const [anular, setAnular] = useState<Adel | null>(null)
  const [edLiq, setEdLiq] = useState<Record<string, { bonos: string; descuentos: string; nota: string }>>({})
  const [pagar, setPagar] = useState<{ l: Liq; origen: 'cuenta' | 'marcar'; cuenta_id: string; fecha: string; ref: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const ok = (m: string) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }

  const cargar = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('personal').select('*').order('nombre'),
      supabase.from('adelantos').select('*, caja_movimientos(anulado), personal(nombre)').eq('mes', mes + '-01').order('creado', { ascending: false }),
    ])
    setLista((a.data as TPersonal[]) ?? []); setAdel((b.data as unknown as Adel[]) ?? [])
    if (esSocio) {
      const { data, error } = await supabase.rpc('liquidacion_mes', { p_mes: mes + '-01' })
      if (error) err(error)
      const l = (data as Liq[]) ?? []; setLiq(l)
      setEdLiq(Object.fromEntries(l.map((x) => [x.personal_id, { bonos: String(Number(x.bonos)), descuentos: String(Number(x.descuentos)), nota: x.nota ?? '' }])))
    }
  }, [mes, esSocio])
  useEffect(() => { cargar() }, [cargar])

  const adelantosDe = (id: string) => adel.filter((a) => a.personal_id === id && !a.anulado && !a.caja_movimientos?.anulado).reduce((s, a) => s + Number(a.monto), 0)
  const activos = lista.filter((x) => x.activo)

  async function guardarPersona(e: FormEvent) {
    e.preventDefault()
    const f = form!
    const d = { nombre: f.nombre!.trim(), puesto: f.puesto!.trim(), sucursal_id: f.sucursal_id || null, telefono: f.telefono?.trim() || null,
      fecha_ingreso: f.fecha_ingreso || null, sueldo: Number(f.sueldoTxt) || 0, funciones: f.funciones?.trim() || null, activo: f.activo ?? true }
    const { error } = f.id ? await supabase.from('personal').update(d).eq('id', f.id) : await supabase.from('personal').insert(d)
    if (error) return err(error)
    setForm(null); ok('Datos guardados.'); cargar()
  }
  async function abrirAdelanto() {
    if (esSocio) { const { data } = await supabase.rpc('cuentas_con_saldo'); setCuentas(((data as CuentaSaldo[]) ?? []).filter((c) => c.activa)) }
    setFoto(null); setNuevoAd({ personal_id: '', monto: '', origen: 'efectivo', cuenta_id: '', nota: '' })
  }
  async function guardarAdelanto(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      const comprobante = foto ? await subirComprobante('adelantos', foto) : null
      const { error } = await supabase.rpc('registrar_adelanto', { p: { ...nuevoAd, monto: Number(nuevoAd!.monto), cuenta_id: nuevoAd!.cuenta_id || null, comprobante, mes: mes + '-01' } })
      if (error) throw error
      setNuevoAd(null); ok(nuevoAd!.origen === 'cuenta' ? 'Adelanto registrado: salió de la cuenta del banco.' : 'Adelanto registrado. También quedó como pago en la caja de hoy.'); cargar()
    } catch (er) { err(er) } finally { setOcupado(false) }
  }
  async function confirmarAnular(motivo: string) {
    const { error } = await supabase.rpc('anular_adelanto', { p_adelanto: anular!.id, p_motivo: motivo })
    if (error) return err(error)
    setAnular(null); ok('Adelanto anulado (también en la caja, si salió de ahí).'); cargar()
  }
  async function guardarLiq(l: Liq) {
    const x = edLiq[l.personal_id]
    const { error } = await supabase.rpc('guardar_liquidacion', { p_personal: l.personal_id, p_mes: mes + '-01', p_bonos: Number(x.bonos) || 0, p_descuentos: Number(x.descuentos) || 0, p_nota: x.nota })
    if (error) return err(error)
    ok(`Liquidación de ${l.nombre} guardada.`); cargar()
  }
  async function abrirPago(l: Liq) {
    const { data } = await supabase.rpc('cuentas_con_saldo'); setCuentas(((data as CuentaSaldo[]) ?? []).filter((c) => c.activa))
    setPagar({ l, origen: 'cuenta', cuenta_id: '', fecha: hoyISO(), ref: '' })
  }
  async function guardarPago(e: FormEvent) {
    e.preventDefault()
    const x = edLiq[pagar!.l.personal_id]
    const g = await supabase.rpc('guardar_liquidacion', { p_personal: pagar!.l.personal_id, p_mes: mes + '-01', p_bonos: Number(x.bonos) || 0, p_descuentos: Number(x.descuentos) || 0, p_nota: x.nota })
    if (g.error) return err(g.error)
    const { data, error } = await supabase.rpc('pagar_liquidacion', { p_personal: pagar!.l.personal_id, p_mes: mes + '-01', p_origen: pagar!.origen, p_cuenta: pagar!.cuenta_id || null, p_fecha: pagar!.fecha, p_referencia: pagar!.ref })
    if (error) return err(error)
    setPagar(null); ok(`Sueldo de ${pagar!.l.nombre} pagado: ${bs(Number(data))}.`); cargar()
  }
  async function deshacerPago(l: Liq) {
    if (!confirm(`¿Deshacer el pago del sueldo de ${l.nombre}? Vuelve a borrador.`)) return
    const { error } = await supabase.rpc('anular_pago_liquidacion', { p_personal: l.personal_id, p_mes: mes + '-01' })
    if (error) return err(error)
    ok('Pago deshecho.'); cargar()
  }
  const calc = (l: Liq) => l.estado === 'pagada' ? Number(l.a_pagar) : Number(l.sueldo) + (Number(edLiq[l.personal_id]?.bonos) || 0) - (Number(edLiq[l.personal_id]?.descuentos) || 0) - Number(l.adelantos)
  const totLiq = (liq ?? []).reduce((a, l) => a + calc(l), 0)

  return (
    <>
      <div className="encabezado">
        <div><h1>Personal</h1><p>Personal por sucursal, hoja de funciones, adelantos y sueldo de fin de mes</p></div>
        <div className="acciones" style={{ marginTop: 0, alignItems: 'center' }}>
          <input type="month" value={mes} onChange={(e) => setMes(e.target.value || hoyISO().slice(0, 7))} style={{ width: 'auto' }} aria-label="Mes" />
          {editar && <button onClick={abrirAdelanto}>+ Adelanto</button>}
          {esSocio && <button className="sec" onClick={() => setForm({ sucursal_id: perfil?.sucursal_id ?? sucursales[0]?.id, sueldoTxt: '', activo: true })}>+ Persona</button>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="pestanas">
        <button className={p === 'lista' ? 'activa' : ''} onClick={() => setP('lista')}>Personal ({activos.length})</button>
        <button className={p === 'adelantos' ? 'activa' : ''} onClick={() => setP('adelantos')}>Adelantos de {nombreMes(mes)}</button>
        {esSocio && <button className={p === 'liquidacion' ? 'activa' : ''} onClick={() => setP('liquidacion')}>Sueldos de fin de mes</button>}
      </div>

      {p === 'lista' && (
        <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
          {lista.length === 0 && <p className="ayuda">Todavía no hay personal registrado.</p>}
          {lista.map((x) => (
            <div key={x.id} className="tarjeta" style={{ marginBottom: 0, opacity: x.activo ? 1 : 0.6 }}>
              <div className="encabezado" style={{ marginBottom: 6 }}>
                <div><h2 style={{ margin: 0 }}>{x.nombre}</h2><div className="ayuda">{x.puesto} · {nombreSucursal(x.sucursal_id)}{!x.activo && ' · inactivo'}</div></div>
              </div>
              <table><tbody>
                <tr><td className="ayuda">Sueldo</td><td className="num">{bs(x.sueldo)}</td></tr>
                <tr><td className="ayuda">Adelantos de {nombreMes(mes).split(' ')[0]}</td><td className="num">{bs(adelantosDe(x.id))}</td></tr>
                {x.telefono && <tr><td className="ayuda">Teléfono</td><td className="num">{x.telefono}</td></tr>}
                {x.fecha_ingreso && <tr><td className="ayuda">Ingresó</td><td className="num">{fecha(x.fecha_ingreso)}</td></tr>}
              </tbody></table>
              <div className="acciones">
                <button className="sec chico" onClick={() => setVer(x)}>Hoja de funciones</button>
                {esSocio && <button className="sec chico" onClick={() => setForm({ ...x, sueldoTxt: String(x.sueldo) })}>Editar</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {p === 'adelantos' && (
        <div className="tarjeta">
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Persona</th><th>De dónde salió</th><th>Nota</th><th className="num">Monto</th><th></th></tr></thead>
            <tbody>
              {adel.length === 0 && <tr><td colSpan={6} className="ayuda">Sin adelantos en este mes.</td></tr>}
              {adel.map((a) => {
                const anul = a.anulado || a.caja_movimientos?.anulado
                return (
                  <tr key={a.id} className={anul ? 'anulado' : ''}>
                    <td>{fecha(a.fecha)}</td><td>{a.personal?.nombre}</td><td>{ORIGEN[a.origen]}</td>
                    <td>{a.nota}{anul && <div className="ayuda">Anulado{a.motivo_anulacion ? `: ${a.motivo_anulacion}` : ' desde la caja'}</div>}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{bs(a.monto)}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{a.comprobante && <button className="sec chico" onClick={() => verComprobante(a.comprobante!).catch(err)}>Recibo</button>}{' '}{esSocio && !anul && <button className="sec chico" onClick={() => setAnular(a)}>Anular</button>}</td>
                  </tr>)
              })}
            </tbody>
          </table></div>
          <p className="ayuda">Los adelantos en efectivo o QR también quedan como pago en la caja del día (con la foto del recibo firmado). Se descuentan solos en el sueldo de fin de mes.</p>
        </div>
      )}

      {p === 'liquidacion' && esSocio && (
        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 10 }}>
            <p className="ayuda" style={{ margin: 0, maxWidth: 640 }}>Líquido a pagar = sueldo + bonos − descuentos − adelantos del mes. Pon bonos y descuentos, guarda y registra el pago de cada persona. La planilla en PDF tiene una columna para que cada uno firme "recibí conforme".</p>
            <button className="sec" disabled={!liq?.length} onClick={() => descargarPdfPlanilla(mes, (liq ?? []).map((l) => ({ ...l, bonos: Number(edLiq[l.personal_id]?.bonos) || 0, descuentos: Number(edLiq[l.personal_id]?.descuentos) || 0, a_pagar: calc(l) })), perfil?.nombre ?? '')}>Planilla en PDF</button>
          </div>
          {!liq ? <div className="cargando">Cargando…</div> : (
            <div className="tabla-env"><table>
              <thead><tr><th>Persona</th><th className="num">Sueldo</th><th className="num">Adelantos</th><th className="num">Bonos</th><th className="num">Descuentos</th><th>Nota</th><th className="num">A pagar</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                {liq.map((l) => {
                  const pag = l.estado === 'pagada'; const e = edLiq[l.personal_id] ?? { bonos: '0', descuentos: '0', nota: '' }
                  const set = (x: Partial<typeof e>) => setEdLiq({ ...edLiq, [l.personal_id]: { ...e, ...x } })
                  return (
                    <tr key={l.personal_id}>
                      <td><strong>{l.nombre}</strong><div className="ayuda">{l.puesto} · {l.sucursal}</div></td>
                      <td className="num">{bs(l.sueldo)}</td><td className="num">{bs(l.adelantos)}</td>
                      <td className="num">{pag ? bs(l.bonos) : <input type="number" min="0" step="0.01" style={{ width: 90 }} value={e.bonos} onChange={(ev) => set({ bonos: ev.target.value })} />}</td>
                      <td className="num">{pag ? bs(l.descuentos) : <input type="number" min="0" step="0.01" style={{ width: 90 }} value={e.descuentos} onChange={(ev) => set({ descuentos: ev.target.value })} />}</td>
                      <td>{pag ? l.nota : <input value={e.nota} onChange={(ev) => set({ nota: ev.target.value })} placeholder="Ej: bono por meta" style={{ minWidth: 140 }} />}</td>
                      <td className="num" style={{ fontWeight: 700, color: calc(l) < 0 ? 'var(--rojo)' : undefined }}>{bs(calc(l))}</td>
                      <td>{pag ? <><span className="chip verde">Pagado</span><div className="ayuda">{fecha(l.fecha_pago)} · {l.origen === 'cuenta' ? l.cuenta : 'marcado'}</div></> : <span className="chip amarillo">Por pagar</span>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{pag ? <button className="sec chico" onClick={() => deshacerPago(l)}>Deshacer</button> : <><button className="sec chico" onClick={() => guardarLiq(l)}>Guardar</button> <button className="chico" onClick={() => abrirPago(l)}>Pagar</button></>}</td>
                    </tr>)
                })}
              </tbody>
              <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={6}>Total de la planilla</td><td className="num">{bs(totLiq)}</td><td colSpan={2}></td></tr></tfoot>
            </table></div>
          )}
          <p className="ayuda">Los sueldos también están como gasto fijo ("Personal · Sueldos") para el punto de equilibrio y el flujo de caja. Al pagar la planilla, marca ese gasto fijo como pagado en Gastos fijos (eligiendo "ya se registró").</p>
        </div>
      )}

      {form && (
        <Modal titulo={form.id ? `Editar · ${form.nombre}` : 'Nueva persona'} onCerrar={() => setForm(null)}>
          <form onSubmit={guardarPersona}>
            <div className="campos">
              <div className="campo"><label>Nombre completo *</label><input required value={form.nombre ?? ''} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></div>
              <div className="campo"><label>Puesto *</label><input required value={form.puesto ?? ''} onChange={(e) => setForm({ ...form, puesto: e.target.value })} placeholder="Secretaria, Técnico, Ayudante…" /></div>
              <div className="campo"><label>Sucursal</label><select value={form.sucursal_id ?? ''} onChange={(e) => setForm({ ...form, sucursal_id: e.target.value || null })}><option value="">Las dos / ninguna</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>
              <div className="campo"><label>Sueldo mensual (Bs) *</label><input type="number" min="0" step="0.01" required value={form.sueldoTxt ?? ''} onChange={(e) => setForm({ ...form, sueldoTxt: e.target.value })} /></div>
              <div className="campo"><label>Teléfono</label><input value={form.telefono ?? ''} onChange={(e) => setForm({ ...form, telefono: e.target.value })} /></div>
              <div className="campo"><label>Fecha de ingreso</label><input type="date" value={form.fecha_ingreso ?? ''} onChange={(e) => setForm({ ...form, fecha_ingreso: e.target.value })} /></div>
              <div className="campo ancho"><label>Hoja de funciones</label><textarea rows={6} value={form.funciones ?? ''} onChange={(e) => setForm({ ...form, funciones: e.target.value })} placeholder={'Una función por línea. Ej:\n- Recibir los vehículos y abrir la orden\n- Cobrar y preparar el cierre de caja'} /></div>
              {form.id && <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={form.activo ?? true} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> Activo (trabaja actualmente)</label></div>}
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setForm(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {ver && (
        <Modal titulo={`Hoja de funciones · ${ver.nombre}`} onCerrar={() => setVer(null)}>
          <p className="ayuda" style={{ marginTop: 0 }}>{ver.puesto} · {nombreSucursal(ver.sucursal_id)}</p>
          {ver.funciones ? <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{ver.funciones}</div> : <p className="ayuda">Todavía no se cargó su hoja de funciones.</p>}
          <div className="acciones"><button className="sec" onClick={() => setVer(null)}>Cerrar</button></div>
        </Modal>
      )}
      {nuevoAd && (
        <Modal titulo={`Adelanto de sueldo · ${nombreMes(mes)}`} onCerrar={() => setNuevoAd(null)}>
          <form onSubmit={guardarAdelanto}>
            <div className="campos">
              <div className="campo"><label>Persona *</label><select required value={nuevoAd.personal_id} onChange={(e) => setNuevoAd({ ...nuevoAd, personal_id: e.target.value })}>
                <option value="">Elegir…</option>{activos.filter((x) => esSocio || x.sucursal_id === perfil?.sucursal_id).map((x) => <option key={x.id} value={x.id}>{x.nombre} · le quedan {bs(Number(x.sueldo) - adelantosDe(x.id))}</option>)}</select></div>
              <div className="campo"><label>Monto (Bs) *</label><input type="number" min="0.01" step="0.01" required value={nuevoAd.monto} onChange={(e) => setNuevoAd({ ...nuevoAd, monto: e.target.value })} /></div>
              <div className="campo"><label>¿De dónde sale? *</label><select value={nuevoAd.origen} onChange={(e) => setNuevoAd({ ...nuevoAd, origen: e.target.value })}>
                <option value="efectivo">Efectivo de la caja</option><option value="qr">QR de la sucursal</option>{esSocio && <option value="cuenta">Cuenta del banco</option>}</select></div>
              {nuevoAd.origen === 'cuenta' && <div className="campo"><label>Cuenta *</label><select required value={nuevoAd.cuenta_id} onChange={(e) => setNuevoAd({ ...nuevoAd, cuenta_id: e.target.value })}><option value="">Elegir…</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {bs(c.saldo)}</option>)}</select></div>}
              <div className="campo ancho"><label>Foto del recibo firmado {nuevoAd.origen !== 'cuenta' ? '*' : ''}</label><input type="file" accept="image/*,application/pdf" capture="environment" required={nuevoAd.origen !== 'cuenta'} onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></div>
              <div className="campo ancho"><label>Nota</label><input value={nuevoAd.nota} onChange={(e) => setNuevoAd({ ...nuevoAd, nota: e.target.value })} placeholder="Ej: adelanto semanal" /></div>
            </div>
            <p className="ayuda">Si sale de la caja, queda también como pago del día en la caja de su sucursal. Los adelantos del mes no pueden pasar el sueldo.</p>
            <div className="acciones"><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar adelanto'}</button><button type="button" className="sec" onClick={() => setNuevoAd(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {pagar && (
        <Modal titulo={`Pagar sueldo · ${pagar.l.nombre}`} onCerrar={() => setPagar(null)}>
          <form onSubmit={guardarPago}>
            <p style={{ marginTop: 0 }}>Líquido a pagar: <strong>{bs(calc(pagar.l))}</strong></p>
            <div className="campos">
              <div className="campo"><label>Fecha del pago *</label><input type="date" required max={hoyISO()} value={pagar.fecha} onChange={(e) => setPagar({ ...pagar, fecha: e.target.value })} /></div>
              <div className="campo ancho"><label>¿Cómo se pagó? *</label>
                <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={pagar.origen === 'cuenta'} onChange={() => setPagar({ ...pagar, origen: 'cuenta' })} />Transferencia desde una cuenta del banco (baja su saldo)</label>
                <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={pagar.origen === 'marcar'} onChange={() => setPagar({ ...pagar, origen: 'marcar' })} />Ya se pagó por otro lado (solo marcar como pagado)</label></div>
              {pagar.origen === 'cuenta' && <div className="campo"><label>Cuenta *</label><select required value={pagar.cuenta_id} onChange={(e) => setPagar({ ...pagar, cuenta_id: e.target.value })}><option value="">Elegir…</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {bs(c.saldo)}</option>)}</select></div>}
              <div className="campo"><label>N° de transferencia</label><input value={pagar.ref} onChange={(e) => setPagar({ ...pagar, ref: e.target.value })} /></div>
            </div>
            <div className="acciones"><button>Registrar pago</button><button type="button" className="sec" onClick={() => setPagar(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {anular && <ModalMotivo titulo="Anular adelanto" onConfirmar={confirmarAnular} onCerrar={() => setAnular(null)} />}
    </>
  )
}
