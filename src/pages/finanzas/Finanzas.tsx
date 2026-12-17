import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fecha, hoyISO, mensajeError } from '../../lib/formato'
import { descargarExcel } from '../../lib/excel'
import { veTodas } from '../../lib/permisos'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import PagarEgreso from '../../components/PagarEgreso'
import ElegirPeriodo, { periodoInicial, rangosDe, type Periodo } from '../../components/ElegirPeriodo'
import type { CxcFila, CxpFila, DevolucionFila, ImpuestosPeriodo, PresupuestoFila } from '../../types'

type Pestana = 'resumen' | 'cobrar' | 'pagar' | 'devoluciones' | 'presupuesto' | 'impuestos'
const TRAMOS = ['Por vencer', '1 a 30 días', '31 a 60 días', '61 a 90 días', 'Más de 90 días']
const FORMA_DEV: Record<string, string> = { saldo: 'Rebajado del saldo', efectivo: 'Efectivo', qr: 'QR', cuenta: 'Banco', nota_credito: 'Nota de crédito', ninguna: 'Sin dinero' }

function Tramos({ filas, sel, set }: { filas: { tramo: string; saldo: number }[]; sel: string; set: (t: string) => void }) {
  return (
    <div className="tramos">
      {TRAMOS.map((t) => {
        const f = filas.filter((x) => x.tramo === t)
        return (
          <div key={t} className={t !== 'Por vencer' && f.length ? 'malo' : ''} style={{ cursor: 'pointer', outline: sel === t ? '2px solid var(--negro)' : undefined }} onClick={() => set(sel === t ? '' : t)}>
            <span className="ayuda">{t === 'Por vencer' ? t : `Vencido ${t[0].toLowerCase() + t.slice(1)}`}</span><strong>{bs(f.reduce((a, x) => a + Number(x.saldo), 0))}</strong><span className="ayuda">{f.length} documento(s)</span>
          </div>
        )
      })}
    </div>
  )
}

export default function Finanzas() {
  const { perfil, puede, esSocio, sucursales } = useAuth()
  const todas = veTodas(perfil)
  const editar = esSocio || puede('finanzas', 'editar')
  const [qs, setQs] = useSearchParams()
  const p = (qs.get('p') as Pestana) || 'resumen'
  const setP = (x: Pestana) => setQs({ p: x })
  const [suc, setSuc] = useState('')
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [cxc, setCxc] = useState<CxcFila[] | null>(null)
  const [cxp, setCxp] = useState<CxpFila[] | null>(null)
  const [tramo, setTramo] = useState('')
  const [pagar, setPagar] = useState<CxpFila | null>(null)
  const [per, setPer] = useState<Periodo>(periodoInicial())
  const [devs, setDevs] = useState<DevolucionFila[] | null>(null)
  const [anular, setAnular] = useState<DevolucionFila | null>(null)
  const [mes, setMes] = useState(hoyISO().slice(0, 7))
  const [pres, setPres] = useState<PresupuestoFila[] | null>(null)
  const [fijos, setFijos] = useState<{ id: string; sucursal: string; grupo: string; concepto: string; detalle: string | null; presupuesto: number; monto_real: number | null; pagado: number; nota: string | null }[]>([])
  const [editPres, setEditPres] = useState<{ grupo_id: string; grupo: string; monto: string; nota: string } | null>(null)
  const [editReal, setEditReal] = useState<{ id: string; titulo: string; monto: string; nota: string } | null>(null)
  const [imp, setImp] = useState<ImpuestosPeriodo | null>(null)
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }
  const ok = (m: string) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }
  const sucArg = todas ? suc || null : null
  const { actual } = rangosDe(per)
  const desdeMes = mes + '-01'
  const hastaMes = (() => { const [a, b] = mes.split('-').map(Number); return new Date(Date.UTC(a, b, 0)).toISOString().slice(0, 10) })()

  const cargar = useCallback(async () => {
    setMsg(null)
    if (p === 'resumen' || p === 'cobrar' || p === 'pagar') {
      const [a, b] = await Promise.all([supabase.rpc('cxc_lista', { p_sucursal: sucArg }), supabase.rpc('cxp_lista', { p_sucursal: sucArg })])
      if (a.error) err(a.error); if (b.error) err(b.error)
      setCxc((a.data as CxcFila[]) ?? []); setCxp((b.data as CxpFila[]) ?? [])
    }
    if (p === 'devoluciones') {
      const { data, error } = await supabase.rpc('devoluciones_lista', { p_desde: actual.desde, p_hasta: actual.hasta, p_sucursal: sucArg })
      if (error) err(error); setDevs((data as DevolucionFila[]) ?? [])
    }
    if (p === 'presupuesto') {
      const [a, b] = await Promise.all([
        supabase.rpc('presupuesto_vs_real', { p_desde: desdeMes, p_hasta: hastaMes, p_sucursal: sucArg }),
        supabase.rpc('gastos_fijos_vs_real', { p_mes: desdeMes }),
      ])
      if (a.error) err(a.error)
      setPres((a.data as PresupuestoFila[]) ?? []); setFijos((b.data as typeof fijos) ?? [])
    }
    if (p === 'impuestos') {
      const { data, error } = await supabase.rpc('impuestos_periodo', { p_desde: actual.desde, p_hasta: actual.hasta, p_sucursal: sucArg })
      if (error) err(error); setImp(data as ImpuestosPeriodo)
    }
  }, [p, sucArg, actual.desde, actual.hasta, desdeMes, hastaMes])
  useEffect(() => { cargar() }, [cargar])

  async function guardarPres(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.rpc('guardar_presupuesto', { p_mes: desdeMes, p_sucursal: sucArg, p_grupo: editPres!.grupo_id, p_monto: Number(editPres!.monto) || 0, p_nota: editPres!.nota })
    if (error) return err(error)
    setEditPres(null); ok('Presupuesto guardado.'); cargar()
  }
  async function guardarReal(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.rpc('cargar_gasto_real', { p_gasto: editReal!.id, p_mes: desdeMes, p_monto: Number(editReal!.monto), p_nota: editReal!.nota })
    if (error) return err(error)
    setEditReal(null); ok('Monto real guardado: ahora se usa para lo que falta pagar y para el flujo de caja.'); cargar()
  }
  async function copiar() {
    const { data, error } = await supabase.rpc('copiar_presupuesto', { p_mes: desdeMes })
    if (error) return err(error)
    ok(`Se copiaron ${data} línea(s) del mes anterior.`); cargar()
  }
  async function confirmarAnular(motivo: string) {
    const { error } = await supabase.rpc('anular_devolucion', { p_id: anular!.id, p_motivo: motivo })
    if (error) return err(error)
    setAnular(null); ok('Devolución anulada: el stock y los saldos volvieron a como estaban.'); cargar()
  }

  const sum = <T,>(l: T[] | null, f: (x: T) => number) => (l ?? []).reduce((a, x) => a + Number(f(x)), 0)
  const cxcF = (cxc ?? []).filter((x) => !tramo || x.tramo === tramo)
  const cxpF = (cxp ?? []).filter((x) => !tramo || x.tramo === tramo)
  const tarjetas = [
    { t: 'Por cobrar', v: sum(cxc, (x) => x.saldo), s: `${(cxc ?? []).length} documento(s)`, ir: 'cobrar' as Pestana },
    { t: 'Por cobrar vencido', v: sum(cxc?.filter((x) => x.dias > 0) ?? [], (x) => x.saldo), s: 'clientes y programa', ir: 'cobrar' as Pestana, malo: true },
    { t: 'Por pagar', v: sum(cxp, (x) => x.saldo), s: `${(cxp ?? []).length} compra(s)`, ir: 'pagar' as Pestana },
    { t: 'Por pagar vencido', v: sum(cxp?.filter((x) => x.dias > 0) ?? [], (x) => x.saldo), s: 'a proveedores', ir: 'pagar' as Pestana, malo: true },
    { t: 'Vence en 7 días', v: sum(cxp?.filter((x) => x.dias <= 0 && x.dias >= -7) ?? [], (x) => x.saldo), s: 'a proveedores', ir: 'pagar' as Pestana },
  ]

  return (
    <>
      <div className="encabezado">
        <div><h1>Finanzas</h1><p>Cuentas por cobrar y por pagar, devoluciones, presupuesto e impuestos</p></div>
        {todas && (
          <select value={suc} onChange={(e) => setSuc(e.target.value)} style={{ width: 'auto', fontWeight: 700 }} aria-label="Sucursal">
            <option value="">Todas las sucursales</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        )}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="pestanas">
        {([['resumen', 'Resumen'], ['cobrar', 'Por cobrar'], ['pagar', 'Por pagar'], ['devoluciones', 'Devoluciones'], ['presupuesto', 'Presupuesto vs real'], ['impuestos', 'Impuestos']] as [Pestana, string][])
          .map(([k, t]) => <button key={k} className={p === k ? 'activa' : ''} onClick={() => { setTramo(''); setP(k) }}>{t}</button>)}
      </div>

      {p === 'resumen' && (
        <>
          <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))' }}>
            {tarjetas.map((x) => (
              <div key={x.t} className="tarjeta" style={{ cursor: 'pointer' }} onClick={() => setP(x.ir)}>
                <div className="ayuda">{x.t}</div><div style={{ fontSize: 22, fontWeight: 800, color: x.malo && x.v > 0 ? 'var(--rojo)' : undefined }}>{bs(x.v)}</div><div className="ayuda">{x.s}</div>
              </div>
            ))}
          </div>
          <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(420px,1fr))' }}>
            <div className="tarjeta"><h2>Antigüedad de lo que nos deben</h2><Tramos filas={cxc ?? []} sel="" set={() => setP('cobrar')} /></div>
            <div className="tarjeta"><h2>Antigüedad de lo que debemos</h2><Tramos filas={cxp ?? []} sel="" set={() => setP('pagar')} /></div>
          </div>
          <p className="ayuda">Los gastos que se pagan con caja chica o en efectivo siguen en <strong>Caja</strong>; las compras en <strong>Compras</strong>. Aquí se ve todo junto sin repetir datos.</p>
        </>
      )}

      {p === 'cobrar' && (
        <div className="tarjeta">
          <Tramos filas={cxc ?? []} sel={tramo} set={setTramo} />
          {!cxc ? <div className="cargando">Cargando…</div> : (
            <div className="tabla-env"><table>
              <thead><tr><th>Debe</th><th>Detalle</th>{todas && !suc && <th>Sucursal</th>}<th>Fecha</th><th>Vence</th><th className="num">Total</th><th className="num">Cobrado</th><th className="num">Saldo</th><th>Estado</th></tr></thead>
              <tbody>
                {cxcF.length === 0 && <tr><td colSpan={9} className="vacio">Nadie nos debe en este grupo.</td></tr>}
                {cxcF.map((x) => (
                  <tr key={x.tipo + x.ref_id}>
                    <td><strong>{x.deudor}</strong>{x.telefono && <div className="ayuda">{x.telefono}</div>}</td>
                    <td>{x.tipo === 'cliente' ? <Link to={`/ordenes/${x.ref_id}`}>Orden N° {x.numero}</Link> : <Link to="/programa">Orden N° {x.numero}</Link>} <span className="ayuda">{x.detalle}</span>{x.credito && <> <span className="chip amarillo">Crédito</span></>}</td>
                    {todas && !suc && <td>{x.sucursal}</td>}
                    <td>{fecha(x.fecha)}</td><td>{fecha(x.vence)}</td>
                    <td className="num">{bs(x.total)}</td><td className="num">{bs(x.cobrado)}</td><td className="num"><strong>{bs(x.saldo)}</strong></td>
                    <td>{x.dias > 0 ? <span className="chip rojo">Vencido {x.dias} días</span> : <span className="chip verde">Vence en {-x.dias} días</span>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={todas && !suc ? 7 : 6}>Total</td><td className="num">{bs(sum(cxcF, (x) => x.saldo))}</td><td></td></tr></tfoot>
            </table></div>
          )}
          <div className="acciones">
            <button className="sec" onClick={() => descargarExcel(`Cuentas_por_cobrar_${hoyISO()}`, [{ nombre: 'Por cobrar', filas: cxcF.map((x) => ({ Deudor: x.deudor, Tipo: x.tipo === 'programa' ? 'Programa' : 'Cliente', Orden: x.numero, Detalle: x.detalle, Sucursal: x.sucursal, Fecha: x.fecha, Vence: x.vence, Total: Number(x.total), Cobrado: Number(x.cobrado), Saldo: Number(x.saldo), 'Días vencido': Math.max(x.dias, 0), Antigüedad: x.tramo, Crédito: x.credito ? 'Sí' : 'No' })) }])}>Descargar Excel</button>
          </div>
          <p className="ayuda">Los cobros se registran en la orden (botón "Registrar pago") o en <Link to="/programa">Programa</Link>. Para entregar con saldo, un socio o Contabilidad autoriza el crédito en la orden.</p>
        </div>
      )}

      {p === 'pagar' && (
        <div className="tarjeta">
          <Tramos filas={cxp ?? []} sel={tramo} set={setTramo} />
          {!cxp ? <div className="cargando">Cargando…</div> : (
            <div className="tabla-env"><table>
              <thead><tr><th>Proveedor</th><th>Compra</th>{todas && !suc && <th>Sucursal</th>}<th>Fecha</th><th>Vence</th><th className="num">Total</th><th className="num">Pagado</th><th className="num">Notas crédito</th><th className="num">Saldo</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                {cxpF.length === 0 && <tr><td colSpan={11} className="vacio">No hay deudas en este grupo.</td></tr>}
                {cxpF.map((x) => (
                  <tr key={x.compra_id}>
                    <td><strong>{x.proveedor}</strong></td><td>N° {x.numero}{x.nro_factura && <div className="ayuda">Factura {x.nro_factura}</div>}</td>
                    {todas && !suc && <td>{x.sucursal}</td>}
                    <td>{fecha(x.fecha)}</td><td>{fecha(x.vence)}</td>
                    <td className="num">{bs(x.total)}</td><td className="num">{bs(x.pagado)}</td><td className="num">{Number(x.notas_credito) ? bs(x.notas_credito) : '—'}</td><td className="num"><strong>{bs(x.saldo)}</strong></td>
                    <td>{x.dias > 0 ? <span className="chip rojo">Vencido {x.dias} días</span> : <span className="chip verde">Vence en {-x.dias} días</span>}</td>
                    <td>{esSocio && <button className="chico" onClick={() => setPagar(x)}>Pagar</button>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={todas && !suc ? 8 : 7}>Total</td><td className="num">{bs(sum(cxpF, (x) => x.saldo))}</td><td colSpan={2}></td></tr></tfoot>
            </table></div>
          )}
          <div className="acciones">
            <button className="sec" onClick={() => descargarExcel(`Cuentas_por_pagar_${hoyISO()}`, [{ nombre: 'Por pagar', filas: cxpF.map((x) => ({ Proveedor: x.proveedor, Compra: x.numero, Factura: x.nro_factura ?? '', Sucursal: x.sucursal, Fecha: x.fecha, Vence: x.vence, Total: Number(x.total), Pagado: Number(x.pagado), 'Notas de crédito': Number(x.notas_credito), Saldo: Number(x.saldo), 'Días vencido': Math.max(x.dias, 0), Antigüedad: x.tramo })) }])}>Descargar Excel</button>
          </div>
          <p className="ayuda">Se puede pagar por partes: cada pago rebaja el saldo. Los pagos los registra un socio.</p>
        </div>
      )}

      {p === 'devoluciones' && (
        <div className="tarjeta">
          <div className="filtros-rep"><ElegirPeriodo p={per} set={setPer} sinComparar /></div>
          {!devs ? <div className="cargando">Cargando…</div> : (
            <div className="tabla-env"><table>
              <thead><tr><th>N°</th><th>Fecha</th><th>De</th><th>Referencia</th><th>Qué se devolvió</th><th>Motivo</th><th>Dinero</th><th className="num">Valor</th><th>Registró</th><th></th></tr></thead>
              <tbody>
                {devs.length === 0 && <tr><td colSpan={10} className="vacio">Sin devoluciones en {actual.etiqueta}.</td></tr>}
                {devs.map((d) => (
                  <tr key={d.id} className={d.anulado ? 'anulado' : ''} title={d.anulado ? `Anulada: ${d.motivo_anulacion}` : ''}>
                    <td>{d.numero}</td><td>{fecha(d.fecha)}</td><td>{d.tipo === 'cliente' ? <span className="chip">Cliente</span> : <span className="chip amarillo">A proveedor</span>}</td>
                    <td>{d.referencia}</td><td>{d.detalle}</td><td>{d.motivo}</td><td>{FORMA_DEV[d.forma]}</td><td className="num">{bs(d.importe)}</td><td>{d.usuario ?? '—'}</td>
                    <td>{editar && !d.anulado && <button className="sec chico" onClick={() => setAnular(d)}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          <p className="ayuda">Las devoluciones de clientes se registran en la orden; las devoluciones a proveedores, en Compras (botón "Devolver"). Al anular una, el stock y los saldos vuelven a como estaban.</p>
        </div>
      )}

      {p === 'presupuesto' && (
        <>
          <div className="tarjeta">
            <div className="filtros-rep">
              <div className="campo"><label>Mes</label><input type="month" value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} /></div>
              {editar && <button className="sec" onClick={copiar}>Copiar presupuesto del mes anterior</button>}
              {pres && <button className="sec" onClick={() => descargarExcel(`Presupuesto_vs_real_${mes}`, [{ nombre: 'Presupuesto vs real', filas: pres.map((x) => ({ Grupo: x.grupo, 'Gastos fijos': Number(x.fijos), 'Presupuesto adicional': Number(x.adicional), Presupuesto: Number(x.presupuesto), Real: Number(x.gasto_real), Diferencia: Number(x.diferencia), '%': x.pct })) }])}>Descargar Excel</button>}
            </div>
            {!pres ? <div className="cargando">Cargando…</div> : (
              <div className="tabla-env"><table>
                <thead><tr><th>Grupo de gasto</th><th className="num">Gastos fijos</th><th className="num">Presupuesto adicional</th><th className="num">Presupuesto</th><th className="num">Real (pagado)</th><th className="num">Diferencia</th><th></th></tr></thead>
                <tbody>
                  {pres.map((x) => (
                    <tr key={x.grupo_id}>
                      <td><strong>{x.grupo}</strong></td><td className="num">{bs(x.fijos)}</td><td className="num">{bs(x.adicional)}</td><td className="num"><strong>{bs(x.presupuesto)}</strong></td><td className="num">{bs(x.gasto_real)}</td>
                      <td className="num"><span className={Number(x.diferencia) > 0 ? 'var-baja' : Number(x.diferencia) < 0 ? 'var-sube' : ''}>{Number(x.diferencia) > 0 ? '+' : ''}{bs(x.diferencia)}{x.pct != null && ` (${x.pct} %)`}</span></td>
                      <td>{editar && <button className="sec chico" onClick={() => setEditPres({ grupo_id: x.grupo_id, grupo: x.grupo, monto: String(x.adicional || ''), nota: '' })}>Presupuesto</button>}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr style={{ fontWeight: 700 }}><td>Total</td><td className="num">{bs(sum(pres, (x) => x.fijos))}</td><td className="num">{bs(sum(pres, (x) => x.adicional))}</td><td className="num">{bs(sum(pres, (x) => x.presupuesto))}</td><td className="num">{bs(sum(pres, (x) => x.gasto_real))}</td><td className="num">{bs(sum(pres, (x) => x.diferencia))}</td><td></td></tr></tfoot>
              </table></div>
            )}
            <p className="ayuda"><strong>Presupuesto</strong> = gastos fijos del grupo (con su monto real si ya se cargó) + un presupuesto adicional para gastos variables (caja chica, compras de gastos). <strong>Real</strong> = lo que se pagó en el mes (caja y banco). En rojo: se gastó más de lo previsto.
              {todas && !suc && ' Con "Todas las sucursales" se ve el total; al elegir una sucursal, los gastos generales se reparten con datos reales.'}</p>
          </div>
          <div className="tarjeta">
            <h2>Gastos fijos del mes: presupuesto y monto real</h2>
            <p className="ayuda" style={{ marginTop: 0 }}>Si una factura llegó por un monto distinto (luz, agua, internet), carga el monto real: así lo que falta pagar y el flujo de caja usan el dato correcto.</p>
            <div className="tabla-env"><table>
              <thead><tr><th>Gasto</th><th>Sucursal</th><th className="num">Presupuesto</th><th className="num">Monto real</th><th className="num">Pagado</th><th></th></tr></thead>
              <tbody>{fijos.map((g) => (
                <tr key={g.id}><td><strong>{g.concepto}</strong> <span className="ayuda">{g.grupo}{g.detalle && ` · ${g.detalle}`}</span>{g.nota && <div className="ayuda">{g.nota}</div>}</td><td>{g.sucursal}</td>
                  <td className="num">{bs(g.presupuesto)}</td><td className="num">{g.monto_real != null ? <strong>{bs(g.monto_real)}</strong> : <span className="ayuda">sin cargar</span>}</td><td className="num">{bs(g.pagado)}</td>
                  <td>{editar && <button className="sec chico" onClick={() => setEditReal({ id: g.id, titulo: g.concepto + (g.detalle ? ` · ${g.detalle}` : ''), monto: String(g.monto_real ?? g.presupuesto), nota: g.nota ?? '' })}>Monto real</button>}</td></tr>
              ))}</tbody>
            </table></div>
          </div>
        </>
      )}

      {p === 'impuestos' && (
        <div className="tarjeta">
          <div className="filtros-rep"><ElegirPeriodo p={per} set={setPer} sinComparar /></div>
          {!imp ? <div className="cargando">Cargando…</div> : (
            <table className="er" style={{ maxWidth: 620 }}><tbody>
              <tr className="sub"><td colSpan={2}>Ventas con factura · {actual.etiqueta}</td></tr>
              <tr className="ind"><td>Ventas facturadas ({imp.facturas_emitidas} órdenes, precio con impuestos)</td><td className="num">{bs(imp.ventas_facturadas)}</td></tr>
              <tr className="ind"><td>Débito fiscal IVA {imp.iva_pct} %</td><td className="num">{bs(imp.debito_fiscal)}</td></tr>
              <tr className="ind"><td>IT {imp.it_pct} %</td><td className="num">{bs(imp.it)}</td></tr>
              <tr className="ind"><td>Venta sin impuestos (base)</td><td className="num">{bs(imp.base_ventas)}</td></tr>
              <tr className="sub"><td colSpan={2}>Compras con factura</td></tr>
              <tr className="ind"><td>Crédito fiscal IVA ({imp.compras_facturadas} facturas{Number(imp.ajuste_devoluciones) > 0 ? `, menos ${bs(imp.ajuste_devoluciones)} por devoluciones` : ''})</td><td className="num">{bs(imp.credito_fiscal)}</td></tr>
              <tr className="sub"><td colSpan={2}>Estimado a pagar</td></tr>
              <tr className="ind"><td>IVA (débito − crédito)</td><td className="num">{bs(imp.iva_a_pagar)}</td></tr>
              {Number(imp.saldo_a_favor) > 0 && <tr className="ind"><td>Saldo a favor de IVA (para el mes siguiente)</td><td className="num">{bs(imp.saldo_a_favor)}</td></tr>}
              <tr className="ind"><td>IT</td><td className="num">{bs(imp.it)}</td></tr>
              <tr className="total"><td>Total estimado</td><td className="num">{bs(imp.total_estimado)}</td></tr>
            </tbody></table>
          )}
          <Aviso tipo="info">Es una guía para la gestión: los precios incluyen el IVA y el IT, y la app los separa. Las tasas se cambian en Configuración. La declaración la debe revisar y presentar el contador.</Aviso>
        </div>
      )}

      {pagar && <PagarEgreso titulo={`Pagar compra N° ${pagar.numero} · ${pagar.proveedor}`} saldo={Number(pagar.saldo)} datos={{ tipo: 'compra', compra_id: pagar.compra_id }}
        onCerrar={() => setPagar(null)} onListo={(m) => { setPagar(null); ok(m); cargar() }} />}
      {anular && <ModalMotivo titulo={`Anular devolución N° ${anular.numero}`} onConfirmar={confirmarAnular} onCerrar={() => setAnular(null)} />}
      {editPres && (
        <Modal titulo={`Presupuesto adicional · ${editPres.grupo}`} onCerrar={() => setEditPres(null)}>
          <form onSubmit={guardarPres}>
            <p style={{ marginTop: 0 }}>Para {mes.split('-').reverse().join('/')}{todas ? (suc ? ` · ${sucursales.find((s) => s.id === suc)?.nombre}` : ' · general (se reparte entre sucursales)') : ''}. Sin contar los gastos fijos, que ya están.</p>
            <div className="campo"><label>Monto (Bs)</label><input type="number" min="0" step="0.01" required value={editPres.monto} onChange={(e) => setEditPres({ ...editPres, monto: e.target.value })} /></div>
            <div className="campo"><label>Nota</label><input value={editPres.nota} onChange={(e) => setEditPres({ ...editPres, nota: e.target.value })} /></div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setEditPres(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {editReal && (
        <Modal titulo={`Monto real · ${editReal.titulo}`} onCerrar={() => setEditReal(null)}>
          <form onSubmit={guardarReal}>
            <div className="campo"><label>Monto real de {mes.split('-').reverse().join('/')} (Bs)</label><input type="number" min="0" step="0.01" required value={editReal.monto} onChange={(e) => setEditReal({ ...editReal, monto: e.target.value })} /></div>
            <div className="campo"><label>Nota</label><input value={editReal.nota} onChange={(e) => setEditReal({ ...editReal, nota: e.target.value })} placeholder="Ej: factura de luz más alta por el compresor" /></div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setEditReal(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}
