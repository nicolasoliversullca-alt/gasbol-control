import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fecha, fechaHora, hoyISO, mensajeError } from '../../lib/formato'
import { FORMAS, TIPOS_PAGO, nombreCliente } from '../../lib/estados'
import type { CajaMovimiento, Cierre, Pago, Sucursal } from '../../types'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import SelectorSucursal, { useSucursalTrabajo } from '../../components/SelectorSucursal'
import ElegirCuenta from '../../components/ElegirCuenta'
import ElegirGasto from '../../components/ElegirGasto'
import { useGastos } from '../../hooks/useGastos'
import CuadroCaja, { type ResumenCaja } from '../../components/CuadroCaja'
import Cuentas from './Cuentas'
// el PDF se arma con una librería grande: se descarga solo al pulsar el botón
const descargarPdfCierre = async (...a: Parameters<typeof import('../../lib/pdfCierre').descargarPdfCierre>) => (await import('../../lib/pdfCierre')).descargarPdfCierre(...a)
// el PDF se arma con una librería grande: se descarga solo al pulsar el botón
const descargarPdfCajaChica = async (...a: Parameters<typeof import('../../lib/pdfCajaChica').descargarPdfCajaChica>) => (await import('../../lib/pdfCajaChica')).descargarPdfCajaChica(...a)

type Pestana = 'hoy' | 'pagos' | 'chica' | 'depositos' | 'cuentas' | 'cierre'
type Resumen = ResumenCaja & { cobros: number; saldo_caja_chica: number }

export default function Caja() {
  const { puede, esSocio, sucursales } = useAuth()
  const editar = puede('caja', 'editar')
  const [sucursal, setSucursal] = useSucursalTrabajo()
  const [p, setP] = useState<Pestana>('hoy')
  const [pagos, setPagos] = useState<Pago[]>([])
  const [movs, setMovs] = useState<CajaMovimiento[]>([])
  const [cierres, setCierres] = useState<Cierre[]>([])
  const [pendientesSocio, setPendientesSocio] = useState<Cierre[]>([])
  const [res, setRes] = useState<Resumen | null>(null)
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [mov, setMov] = useState<{ tipo: CajaMovimiento['tipo']; monto: string; concepto: string; foto: File | null; cuenta_id: string; origen: 'efectivo' | 'qr' | 'externo'; concepto_id?: string } | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [anular, setAnular] = useState<string | null>(null)
  const [cierre, setCierre] = useState({ contado: '', qr_banco: '', explicacion: '' })
  const [revisar, setRevisar] = useState<{ c: Cierre; aprobar: boolean; comentario: string } | null>(null)
  const hoy = hoyISO()
  const suc: Sucursal | undefined = sucursales.find((s) => s.id === sucursal)

  const cargar = useCallback(async () => {
    if (!sucursal) return
    const [a, b, c, d, e, us] = await Promise.all([
      supabase.from('pagos').select('*, ordenes(numero, tipo, cliente_nombre, vehiculos(placa), clientes(nombre))').eq('sucursal_id', sucursal).eq('fecha', hoy).order('creado', { ascending: false }),
      supabase.from('caja_movimientos').select('*').eq('sucursal_id', sucursal).order('creado', { ascending: false }).limit(200),
      supabase.from('cierres_caja').select('*').eq('sucursal_id', sucursal).order('fecha', { ascending: false }).limit(31),
      supabase.rpc('resumen_caja', { p_sucursal: sucursal, p_fecha: hoy }),
      esSocio ? supabase.from('cierres_caja').select('*').eq('estado', 'pendiente_socio').order('fecha') : Promise.resolve({ data: [] }),
      supabase.from('profiles').select('id, nombre'),
    ])
    setPagos((a.data as Pago[]) ?? []); setMovs((b.data as CajaMovimiento[]) ?? []); setCierres((c.data as Cierre[]) ?? [])
    setRes((d.data as Resumen) ?? null); setPendientesSocio((e.data as Cierre[]) ?? [])
    setNombres(Object.fromEntries((us.data ?? []).map((u: { id: string; nombre: string | null }) => [u.id, u.nombre ?? ''])))
  }, [sucursal, hoy, esSocio])
  useEffect(() => { cargar() }, [cargar])

  const ok = (m: string) => { setMsg({ t: 'ok', m }); cargar() }
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }
  const cierreHoy = cierres.find((c) => c.fecha === hoy)
  const [generando, setGenerando] = useState<string | null>(null)
  const { etiqueta } = useGastos()
  async function pdfCC(reposicionId?: string) {
    setGenerando(reposicionId ?? 'cc')
    try { await descargarPdfCajaChica(sucursal, suc?.nombre ?? '', Number(suc?.tope_caja_chica ?? 0), reposicionId) }
    catch (e) { err(e) }
    finally { setGenerando(null) }
  }
  async function pdf(c: Cierre) {
    setGenerando(c.id)
    try { await descargarPdfCierre(c, sucursales.find((x) => x.id === c.sucursal_id)?.nombre ?? '') }
    catch (e) { err(e) }
    finally { setGenerando(null) }
  }
  const diaCerrado = cierreHoy && cierreHoy.estado !== 'devuelto'

  async function guardarMov(e: FormEvent) {
    e.preventDefault()
    const f = mov!
    setGuardando(true)
    try {
      let ruta: string | null = null
      if (f.foto) {
        const ext = (f.foto.name.split('.').pop() || 'jpg').toLowerCase()
        ruta = `${sucursal}/${hoy}/${crypto.randomUUID()}.${ext}`
        const { error } = await supabase.storage.from('comprobantes').upload(ruta, f.foto, { contentType: f.foto.type || undefined })
        if (error) throw error
      }
      const { error } = await supabase.from('caja_movimientos').insert({ sucursal_id: sucursal, tipo: f.tipo, monto: Number(f.monto), concepto: f.concepto.trim(), comprobante: ruta, cuenta_id: f.tipo === 'deposito_banco' ? f.cuenta_id || null : null, origen: f.tipo === 'reposicion_caja_chica' ? f.origen : null, concepto_id: f.concepto_id || null })
      if (error) throw error
      setMov(null); ok('Registrado.')
    } catch (e2) { err(e2) } finally { setGuardando(false) }
  }

  async function verFoto(ruta: string) {
    const { data, error } = await supabase.storage.from('comprobantes').createSignedUrl(ruta, 300)
    if (error) return err(error)
    window.open(data.signedUrl, '_blank')
  }

  async function firmar(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.rpc('firmar_cierre', {
      p_sucursal: sucursal, p_contado: Number(cierre.contado), p_explicacion: cierre.explicacion || null,
      p_qr_banco: cierre.qr_banco === '' ? null : Number(cierre.qr_banco),
    })
    if (error) return err(error)
    setCierre({ contado: '', qr_banco: '', explicacion: '' }); ok('Cierre firmado. Falta la firma del socio.')
  }

  async function firmarSocio(e: FormEvent) {
    e.preventDefault()
    const r = revisar!
    const { error } = await supabase.rpc('firmar_cierre_socio', { p_cierre: r.c.id, p_aprobar: r.aprobar, p_comentario: r.comentario || null })
    setRevisar(null)
    error ? err(error) : ok(r.aprobar ? 'Cierre firmado por el socio. Día cerrado.' : 'Cierre devuelto a la sucursal.')
  }

  const chica = movs.filter((m) => m.tipo === 'gasto_caja_chica' || m.tipo === 'reposicion_caja_chica')
  const pagosDia = movs.filter((m) => m.tipo === 'pago_efectivo' || m.tipo === 'pago_qr')
  const ETIQ: Record<CajaMovimiento['tipo'], [string, string]> = {
    gasto_caja_chica: ['Gasto caja chica', 'rojo'], reposicion_caja_chica: ['Reposición', 'verde'], deposito_banco: ['Depósito', ''],
    pago_efectivo: ['Pago en efectivo', 'rojo'], pago_qr: ['Pago por QR', 'rojo'],
  }
  const ORIGEN: Record<string, string> = { efectivo: 'del efectivo', qr: 'de la cuenta QR', externo: 'traído por un socio' }
  const depositos = movs.filter((m) => m.tipo === 'deposito_banco')
  const difCierre = cierre.contado !== '' && res ? Number(cierre.contado) - Number(res.esperado) : 0
  const difQr = cierre.qr_banco !== '' && res ? Number(cierre.qr_banco) - Number(res.qr_esperado) : 0
  const nombreSuc = (id: string) => sucursales.find((s) => s.id === id)?.nombre ?? ''
  const [cuentasNombre, setCuentasNombre] = useState<Record<string, string>>({})
  useEffect(() => { supabase.rpc('cuentas_para_deposito').then(({ data }) => setCuentasNombre(Object.fromEntries(((data ?? []) as { id: string; nombre: string }[]).map((c) => [c.id, c.nombre])))) }, [])

  const FilaMov = ({ m }: { m: CajaMovimiento }) => (
    <tr className={m.anulado ? 'anulado' : ''} title={m.anulado ? `Anulado: ${m.motivo_anulacion}` : ''}>
      <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(m.creado)}</td>
      <td><span className={'chip ' + ETIQ[m.tipo][1]}>{ETIQ[m.tipo][0]}</span>{m.origen && <div className="ayuda">{ORIGEN[m.origen]}</div>}</td>
      <td>{m.concepto_id && <div style={{ fontWeight: 700, fontSize: '.85rem' }}>{etiqueta(m.concepto_id)}</div>}{m.concepto}{m.tipo === 'deposito_banco' && m.cuenta_id && <div className="ayuda">→ {cuentasNombre[m.cuenta_id] ?? 'cuenta'}</div>}</td>
      <td className="num">{bs(m.monto)}</td>
      <td>{m.usuario ? nombres[m.usuario] : '—'}</td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {m.comprobante && <button className="sec chico" onClick={() => verFoto(m.comprobante!)}>Ver foto</button>}{' '}
        {m.tipo === 'reposicion_caja_chica' && !m.anulado && <button className="sec chico" title="Rendición de los gastos que justificaron esta reposición" onClick={() => pdfCC(m.id)} disabled={generando === m.id}>{generando === m.id ? '…' : 'PDF rendición'}</button>}{' '}
        {esSocio && !m.anulado && <button className="sec chico" onClick={() => setAnular(m.id)}>Anular</button>}
      </td>
    </tr>
  )

  return (
    <>
      <div className="encabezado">
        <div><h1>Caja</h1><p>Sucursal <SelectorSucursal valor={sucursal} cambiar={setSucursal} /> · hoy {fecha(hoy)}</p></div>
        {diaCerrado && <span className="chip negro">Caja de hoy cerrada</span>}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      {esSocio && pendientesSocio.length > 0 && (
        <div className="tarjeta" style={{ borderColor: 'var(--rojo)' }}>
          <h2>Cierres esperando tu firma</h2>
          <div className="tabla-env"><table>
            <thead><tr><th>Sucursal</th><th>Fecha</th><th className="num">Efectivo esperado</th><th className="num">Contado</th><th className="num">Dif.</th><th className="num">Saldo QR</th><th className="num">QR banco</th><th>Explicación</th><th>Firmó</th><th></th></tr></thead>
            <tbody>{pendientesSocio.map((c) => (
              <tr key={c.id}>
                <td>{nombreSuc(c.sucursal_id)}</td><td>{fecha(c.fecha)}</td><td className="num">{bs(c.esperado)}</td><td className="num">{bs(c.contado)}</td>
                <td className="num" style={{ color: Number(c.diferencia) !== 0 ? 'var(--rojo)' : undefined, fontWeight: 700 }}>{bs(c.diferencia)}</td>
                <td className="num">{bs(c.qr_esperado)}</td>
                <td className="num" style={{ color: Number(c.qr_diferencia) ? 'var(--rojo)' : undefined }}>{c.qr_banco === null ? '—' : bs(c.qr_banco)}</td>
                <td>{c.explicacion ?? '—'}</td><td>{c.secretaria_id ? nombres[c.secretaria_id] : ''}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="chico" onClick={() => setRevisar({ c, aprobar: true, comentario: '' })}>Firmar</button>{' '}
                  <button className="sec chico" onClick={() => setRevisar({ c, aprobar: false, comentario: '' })}>Devolver</button>{' '}
                  <button className="sec chico" onClick={() => pdf(c)} disabled={generando === c.id}>PDF</button>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      )}

      {res && <CuadroCaja r={res} />}

      <div className="pestanas">
        {([['hoy', 'Cobros de hoy'], ['pagos', 'Pagos del día'], ['chica', 'Caja chica'], ['depositos', 'Depósitos al banco'], ['cuentas', 'Cuentas del banco'], ['cierre', 'Cierre del día']] as [Pestana, string][]).map(([k, t]) =>
          <button key={k} className={p === k ? 'activa' : ''} onClick={() => setP(k)}>{t}</button>)}
      </div>

      {p === 'hoy' && (
        <>
          <p className="ayuda">Cada cobro se registra desde su orden. <Link to="/ordenes">Ir a órdenes</Link></p>
          <div className="tabla-env"><table>
            <thead><tr><th>Hora</th><th>Orden</th><th>Placa / cliente</th><th>Forma</th><th>Tipo</th><th className="num">Monto</th><th>Cobró</th></tr></thead>
            <tbody>{pagos.length === 0 ? <tr><td colSpan={7} className="vacio">Sin cobros hoy.</td></tr> : pagos.map((pg) => (
              <tr key={pg.id} className={pg.anulado ? 'anulado' : ''}>
                <td>{fechaHora(pg.creado)}</td>
                <td><Link to={`/ordenes/${pg.orden_id}`}>N° {pg.ordenes?.numero}</Link></td>
                <td>{pg.ordenes?.vehiculos?.placa ?? 'Venta'} · {pg.ordenes ? nombreCliente(pg.ordenes as { clientes?: { nombre: string } | null; cliente_nombre: string | null }) : ''}</td>
                <td>{FORMAS[pg.forma]}</td><td>{TIPOS_PAGO[pg.tipo]}</td><td className="num">{bs(pg.monto)}</td><td>{pg.usuario ? nombres[pg.usuario] : ''}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}

      {p === 'pagos' && (
        <>
          {editar && !diaCerrado && (
            <div className="acciones" style={{ marginTop: 0, marginBottom: 12 }}>
              <button onClick={() => setMov({ tipo: 'pago_efectivo', monto: '', concepto: '', foto: null, cuenta_id: '', origen: 'efectivo' })}>+ Pago en efectivo</button>
              <button className="sec" onClick={() => setMov({ tipo: 'pago_qr', monto: '', concepto: '', foto: null, cuenta_id: '', origen: 'efectivo' })}>+ Pago por QR</button>
            </div>
          )}
          <p className="ayuda">Pagos hechos con el efectivo de la caja o desde la cuenta QR de la sucursal: proveedores, servicios, adelantos, etc. Cada uno lleva foto del comprobante. Los gastos chicos van por caja chica.</p>
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Concepto</th><th className="num">Monto</th><th>Registró</th><th></th></tr></thead>
            <tbody>{pagosDia.length === 0 ? <tr><td colSpan={6} className="vacio">Sin pagos registrados.</td></tr> : pagosDia.map((m) => <FilaMov key={m.id} m={m} />)}</tbody>
          </table></div>
        </>
      )}

      {p === 'chica' && (
        <>
          {(
            <div className="acciones" style={{ marginTop: 0, marginBottom: 12 }}>
              {editar && <button onClick={() => setMov({ tipo: 'gasto_caja_chica', monto: '', concepto: '', foto: null, cuenta_id: '', origen: 'efectivo' })}>+ Gasto de caja chica</button>}
              {editar && <button className="sec" onClick={() => setMov({ tipo: 'reposicion_caja_chica', monto: String(Math.max(Number(suc?.tope_caja_chica ?? 0) - Number(res?.saldo_caja_chica ?? 0), 0)), concepto: 'Reposición de caja chica', foto: null, cuenta_id: '', origen: 'efectivo' })}>Reponer caja chica</button>}
              <button className="sec" onClick={() => pdfCC()} disabled={generando === 'cc'}>{generando === 'cc' ? 'Generando…' : '📄 Rendición de gastos (antes de reponer)'}</button>
            </div>
          )}
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Concepto</th><th className="num">Monto</th><th>Registró</th><th></th></tr></thead>
            <tbody>{chica.length === 0 ? <tr><td colSpan={6} className="vacio">Sin movimientos. Empieza con "Reponer caja chica" para cargar el fondo.</td></tr> : chica.map((m) => <FilaMov key={m.id} m={m} />)}</tbody>
          </table></div>
        </>
      )}

      {p === 'depositos' && (
        <>
          {editar && !diaCerrado && <div className="acciones" style={{ marginTop: 0, marginBottom: 12 }}><button onClick={() => setMov({ tipo: 'deposito_banco', monto: '', concepto: '', foto: null, cuenta_id: '', origen: 'efectivo' })}>+ Registrar depósito al banco</button></div>}
          <p className="ayuda">El efectivo que se deposita al banco sale de la caja del día.</p>
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Banco / detalle</th><th className="num">Monto</th><th>Registró</th><th></th></tr></thead>
            <tbody>{depositos.length === 0 ? <tr><td colSpan={6} className="vacio">Sin depósitos.</td></tr> : depositos.map((m) => <FilaMov key={m.id} m={m} />)}</tbody>
          </table></div>
        </>
      )}

      {p === 'cuentas' && <Cuentas onMsg={(m) => { setMsg(m); window.scrollTo(0, 0) }} />}

      {p === 'cierre' && res && (
        <>
          <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(320px,1fr))' }}>
            <div className="tarjeta" style={{ background: '#f3faef' }}>
              <h2>💵 Efectivo</h2>
              <table><tbody>
                <tr><td>Saldo inicial</td><td className="num">{bs(res.saldo_inicial)}</td></tr>
                <tr><td>+ Efectivo cobrado</td><td className="num">{bs(res.efectivo)}</td></tr>
                <tr><td>− Pagos en efectivo</td><td className="num">{bs(res.pagos_efectivo)}</td></tr>
                <tr><td>− Depósitos al banco</td><td className="num">{bs(res.depositos_banco)}</td></tr>
                <tr><td>− Reposición de caja chica</td><td className="num">{bs(res.repos_efectivo)}</td></tr>
                <tr><td><strong>= Saldo final en efectivo</strong></td><td className="num"><strong>{bs(res.esperado)}</strong></td></tr>
              </tbody></table>
            </div>
            <div className="tarjeta" style={{ background: '#f3f8fd' }}>
              <h2>📱 {res.cuenta_qr ?? 'Cuenta QR'}</h2>
              {res.cuenta_qr ? (
                <table><tbody>
                  <tr><td>Saldo inicial</td><td className="num">{bs(res.qr_saldo_inicial)}</td></tr>
                  <tr><td>+ QR cobrado</td><td className="num">{bs(res.qr)}</td></tr>
                  {Number(res.qr_entradas) - Number(res.qr) > 0 && <tr><td>+ Depósitos a esta cuenta</td><td className="num">{bs(Number(res.qr_entradas) - Number(res.qr))}</td></tr>}
                  <tr><td>− Pagos por QR</td><td className="num">{bs(res.qr_pagos)}</td></tr>
                  <tr><td>− Reposición de caja chica</td><td className="num">{bs(res.qr_repos)}</td></tr>
                  {Number(res.qr_otras_salidas) > 0 && <tr><td>− Transferencias / retiros</td><td className="num">{bs(res.qr_otras_salidas)}</td></tr>}
                  <tr><td><strong>= Saldo final en QR</strong></td><td className="num"><strong>{bs(res.qr_esperado)}</strong></td></tr>
                </tbody></table>
              ) : <p className="ayuda">Esta sucursal no tiene cuenta QR. Un socio la crea en Configuración → Cuentas bancarias.</p>}
            </div>
            <div className="tarjeta" style={{ background: '#fef6f1' }}>
              <h2>🧾 Caja chica</h2>
              <table><tbody>
                <tr><td>Saldo inicial</td><td className="num">{bs(res.cc_saldo_inicial)}</td></tr>
                <tr><td>− Gastado hoy</td><td className="num">{bs(res.cc_gastos)}</td></tr>
                <tr><td>+ Reposición</td><td className="num">{bs(res.cc_reposiciones)}</td></tr>
                <tr><td><strong>= Saldo final en caja chica</strong></td><td className="num"><strong>{bs(res.cc_saldo_final)}</strong></td></tr>
              </tbody></table>
            </div>
            <div className="tarjeta">
              {cierreHoy && cierreHoy.estado !== 'devuelto' ? (
                <>
                  <h2>Cierre de hoy</h2>
                  <p>Efectivo contado: <strong>{bs(cierreHoy.contado)}</strong> · diferencia <strong style={{ color: Number(cierreHoy.diferencia) ? 'var(--rojo)' : 'var(--verde)' }}>{bs(cierreHoy.diferencia)}</strong></p>
                  <p>QR: saldo {bs(cierreHoy.qr_esperado)}{cierreHoy.qr_banco !== null && <> · según el banco {bs(cierreHoy.qr_banco)} · diferencia <strong style={{ color: Number(cierreHoy.qr_diferencia) ? 'var(--rojo)' : 'var(--verde)' }}>{bs(cierreHoy.qr_diferencia)}</strong></>}</p>
                  {cierreHoy.explicacion && <p>Explicación: {cierreHoy.explicacion}</p>}
                  <p>1.ª firma: {cierreHoy.secretaria_id ? nombres[cierreHoy.secretaria_id] : ''} · {fechaHora(cierreHoy.firma_secretaria)}</p>
                  <p>2.ª firma (socio): {cierreHoy.estado === 'cerrado' ? `${nombres[cierreHoy.socio_id ?? ''] ?? ''} · ${fechaHora(cierreHoy.firma_socio)}` : <span className="chip amarillo">Pendiente</span>}</p>
                  <div className="acciones"><button onClick={() => pdf(cierreHoy)} disabled={generando === cierreHoy.id}>{generando === cierreHoy.id ? 'Generando…' : '📄 Descargar PDF para imprimir'}</button></div>
                </>
              ) : editar ? (
                <form onSubmit={firmar}>
                  <h2>Cerrar la caja de hoy</h2>
                  {cierreHoy?.estado === 'devuelto' && <Aviso tipo="info">El socio devolvió el cierre: {cierreHoy.comentario_socio}</Aviso>}
                  <div className="campo"><label>Efectivo contado (Bs) *</label><input type="number" step="0.01" min="0" required value={cierre.contado} onChange={(e) => setCierre({ ...cierre, contado: e.target.value })} /></div>
                  {cierre.contado !== '' && <p style={{ margin: '6px 0' }}>Diferencia en efectivo: <strong style={{ color: difCierre ? 'var(--rojo)' : 'var(--verde)' }}>{bs(difCierre)}</strong></p>}
                  {res.cuenta_qr && (
                    <div className="campo" style={{ marginTop: 10 }}><label>Saldo de la cuenta QR según el banco (Bs)</label>
                      <input type="number" step="0.01" value={cierre.qr_banco} onChange={(e) => setCierre({ ...cierre, qr_banco: e.target.value })} placeholder="Opcional: el que muestra la app del banco" />
                      {cierre.qr_banco !== '' && <div style={{ marginTop: 6 }}>Diferencia en QR: <strong style={{ color: difQr ? 'var(--rojo)' : 'var(--verde)' }}>{bs(difQr)}</strong></div>}
                    </div>
                  )}
                  {(difCierre !== 0 || difQr !== 0) && <div className="campo" style={{ marginTop: 10 }}><label>Explicación de la diferencia *</label><textarea rows={2} required value={cierre.explicacion} onChange={(e) => setCierre({ ...cierre, explicacion: e.target.value })} /></div>}
                  <div className="acciones"><button>Firmar cierre</button></div>
                  <p className="ayuda">Después de firmar no se puede registrar ningún movimiento hoy en esta sucursal (cobros, pagos, depósitos ni caja chica). Luego firma un socio.</p>
                </form>
              ) : <p className="ayuda">Tu usuario solo puede ver la caja.</p>}
            </div>
          </div>
          <h3>Últimos cierres</h3>
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th className="num">Efectivo esperado</th><th className="num">Contado</th><th className="num">Dif.</th><th className="num">Saldo QR</th><th className="num">QR banco</th><th>Explicación</th><th>Firmas</th><th>Estado</th><th></th></tr></thead>
            <tbody>{cierres.length === 0 ? <tr><td colSpan={10} className="vacio">Sin cierres todavía.</td></tr> : cierres.map((c) => (
              <tr key={c.id}>
                <td>{fecha(c.fecha)}</td><td className="num">{bs(c.esperado)}</td><td className="num">{bs(c.contado)}</td>
                <td className="num" style={{ color: Number(c.diferencia) ? 'var(--rojo)' : undefined }}>{bs(c.diferencia)}</td>
                <td className="num">{bs(c.qr_esperado)}</td>
                <td className="num" style={{ color: Number(c.qr_diferencia) ? 'var(--rojo)' : undefined }}>{c.qr_banco === null ? '—' : bs(c.qr_banco)}</td>
                <td>{c.explicacion ?? '—'}{c.comentario_socio && <div className="ayuda">Socio: {c.comentario_socio}</div>}</td>
                <td>{c.secretaria_id ? nombres[c.secretaria_id] : ''}{c.socio_id && ` + ${nombres[c.socio_id] ?? ''}`}</td>
                <td>{c.estado === 'cerrado' ? <span className="chip verde">Cerrado</span> : c.estado === 'devuelto' ? <span className="chip rojo">Devuelto</span> : <span className="chip amarillo">Falta socio</span>}</td>
                <td><button className="sec chico" onClick={() => pdf(c)} disabled={generando === c.id}>{generando === c.id ? '…' : 'PDF'}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}

      {mov && (
        <Modal titulo={{ gasto_caja_chica: 'Gasto de caja chica', reposicion_caja_chica: 'Reponer caja chica', deposito_banco: 'Depósito al banco', pago_efectivo: 'Pago en efectivo', pago_qr: 'Pago por QR' }[mov.tipo]} onCerrar={() => setMov(null)}>
          <form onSubmit={guardarMov}>
            <div className="campos">
              <div className="campo"><label>Monto (Bs) *</label><input type="number" step="0.01" min="0.01" required value={mov.monto} onChange={(e) => setMov({ ...mov, monto: e.target.value })} />
                {mov.tipo === 'gasto_caja_chica' && <div className="ayuda">Saldo de caja chica: {bs(res?.saldo_caja_chica)}</div>}
                {(mov.tipo === 'pago_efectivo' || mov.tipo === 'deposito_banco' || (mov.tipo === 'reposicion_caja_chica' && mov.origen === 'efectivo')) && <div className="ayuda">Efectivo en caja: {bs(res?.esperado)}</div>}
                {(mov.tipo === 'pago_qr' || (mov.tipo === 'reposicion_caja_chica' && mov.origen === 'qr')) && <div className="ayuda">Saldo en la cuenta QR: {bs(res?.qr_esperado)}</div>}
                {mov.tipo === 'reposicion_caja_chica' && <div className="ayuda">Máximo hasta el tope: {bs(Math.max(Number(suc?.tope_caja_chica ?? 0) - Number(res?.saldo_caja_chica ?? 0), 0))}</div>}
              </div>
              {mov.tipo === 'reposicion_caja_chica' && (
                <div className="campo"><label>¿De dónde sale el dinero? *</label>
                  <select value={mov.origen} onChange={(e) => setMov({ ...mov, origen: e.target.value as 'efectivo' | 'qr' | 'externo' })}>
                    <option value="efectivo">Del efectivo de la caja</option>
                    <option value="qr">De la cuenta QR de la sucursal</option>
                    <option value="externo">Lo trae un socio</option>
                  </select>
                </div>
              )}
              {mov.tipo === 'deposito_banco' && <ElegirCuenta valor={mov.cuenta_id} cambiar={(id) => setMov({ ...mov, cuenta_id: id })} sucursalId={sucursal} />}
              {(mov.tipo === 'gasto_caja_chica' || mov.tipo.startsWith('pago')) && <ElegirGasto valor={mov.concepto_id ?? ''} cambiar={(id) => setMov({ ...mov, concepto_id: id })} />}
              <div className="campo"><label>{mov.tipo === 'deposito_banco' ? 'N° de comprobante / detalle *' : (mov.tipo === 'gasto_caja_chica' || mov.tipo.startsWith('pago')) ? 'Detalle (opcional)' : 'Concepto *'}</label><input required={!(mov.tipo === 'gasto_caja_chica' || mov.tipo.startsWith('pago'))} value={mov.concepto} onChange={(e) => setMov({ ...mov, concepto: e.target.value })} placeholder={mov.tipo === 'gasto_caja_chica' ? 'Ej: agua, limpieza, pasajes…' : mov.tipo.startsWith('pago') ? 'Ej: pago a proveedor de filtros, internet, adelanto…' : ''} /></div>
              {mov.tipo !== 'reposicion_caja_chica' && (
                <div className="campo ancho"><label>Foto del comprobante {mov.tipo === 'deposito_banco' ? '(opcional)' : '*'}</label>
                  <input type="file" accept="image/*,application/pdf" capture="environment" required={mov.tipo !== 'deposito_banco'} onChange={(e) => setMov({ ...mov, foto: e.target.files?.[0] ?? null })} />
                </div>
              )}
            </div>
            <div className="acciones"><button disabled={guardando}>{guardando ? 'Guardando…' : 'Registrar'}</button><button type="button" className="sec" onClick={() => setMov(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {revisar && (
        <Modal titulo={revisar.aprobar ? `Firmar cierre del ${fecha(revisar.c.fecha)}` : 'Devolver cierre'} onCerrar={() => setRevisar(null)}>
          <form onSubmit={firmarSocio}>
            <p>Efectivo: esperado {bs(revisar.c.esperado)} · contado {bs(revisar.c.contado)} · diferencia <strong>{bs(revisar.c.diferencia)}</strong></p>
            <p>QR: saldo {bs(revisar.c.qr_esperado)}{revisar.c.qr_banco !== null && <> · según el banco {bs(revisar.c.qr_banco)} · diferencia <strong>{bs(revisar.c.qr_diferencia)}</strong></>}</p>
            <div className="campo"><label>Comentario {revisar.aprobar ? '(opcional)' : '*'}</label><textarea rows={2} required={!revisar.aprobar} value={revisar.comentario} onChange={(e) => setRevisar({ ...revisar, comentario: e.target.value })} /></div>
            {!revisar.aprobar && <p className="ayuda">La sucursal deberá volver a contar y firmar.</p>}
            <div className="acciones"><button>{revisar.aprobar ? 'Firmar' : 'Devolver'}</button><button type="button" className="sec" onClick={() => setRevisar(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {anular && (
        <ModalMotivo titulo="Anular movimiento de caja" onCerrar={() => setAnular(null)} onConfirmar={async (m) => {
          const { error } = await supabase.from('caja_movimientos').update({ anulado: true, motivo_anulacion: m }).eq('id', anular)
          setAnular(null); error ? err(error) : ok('Movimiento anulado.')
        }} />
      )}
    </>
  )
}
