import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, mensajeError } from '../../lib/formato'
import { descargarExcel } from '../../lib/excel'
// el PDF se arma con una librería grande: se descarga solo al pulsar el botón
const descargarPdfReporte = async (...a: Parameters<typeof import('../../lib/pdfTabla').descargarPdfReporte>) => (await import('../../lib/pdfTabla')).descargarPdfReporte(...a)
import { rango, variacion } from '../../lib/periodos'
import { veTodas } from '../../lib/permisos'
import Aviso from '../../components/Aviso'
import Variacion from '../../components/Variacion'
import ElegirPeriodo, { periodoInicial, rangosDe, type Periodo } from '../../components/ElegirPeriodo'
import type { EstadoResultados, FlujoReal, RentaFila } from '../../types'

type Pestana = 'resultados' | 'rentabilidad' | 'evolucion' | 'flujo'
const AGRUPAR: [string, string][] = [['item', 'Producto y servicio'], ['servicio', 'Solo servicios'], ['producto', 'Solo productos'], ['cliente', 'Cliente'],
  ['canal', 'Programa del gobierno / particular'], ['tecnico', 'Técnico'], ['sucursal', 'Sucursal'], ['orden', 'Orden']]
const COLUMNAS: { k: keyof RentaFila; t: string; pct?: boolean; num?: boolean }[] = [
  { k: 'unidades', t: 'Unidades', num: true }, { k: 'ventas', t: 'Ventas' }, { k: 'devoluciones', t: 'Devoluciones' }, { k: 'impuestos', t: 'Impuestos' },
  { k: 'ventas_netas', t: 'Ventas netas' }, { k: 'costo', t: 'Costo' }, { k: 'utilidad_bruta', t: 'Utilidad bruta' }, { k: 'margen_bruto', t: 'Margen bruto', pct: true },
  { k: 'gasto_asignado', t: 'Gastos asignados' }, { k: 'utilidad', t: 'Utilidad después de gastos' }, { k: 'margen', t: 'Margen final', pct: true }, { k: 'ordenes', t: 'Órdenes', num: true }]
const COL_INICIAL: (keyof RentaFila)[] = ['unidades', 'ventas_netas', 'costo', 'utilidad_bruta', 'margen_bruto', 'gasto_asignado', 'utilidad', 'margen']
const fmt = (c: { pct?: boolean; num?: boolean }, v: unknown) => v == null ? '—' : c.pct ? `${Number(v).toFixed(1)} %` : c.num ? String(Number(v)) : bs(Number(v))
const n = (x: unknown) => Number(x ?? 0)

export default function Rentabilidad() {
  const { perfil, sucursales } = useAuth()
  const todas = veTodas(perfil)
  const [qs, setQs] = useSearchParams()
  const p = (qs.get('p') as Pestana) || 'resultados'
  const [suc, setSuc] = useState('')
  const [per, setPer] = useState<Periodo>(periodoInicial())
  const [msg, setMsg] = useState<string>('')
  const [er, setEr] = useState<{ a: EstadoResultados; b: EstadoResultados | null } | null>(null)
  const [ren, setRen] = useState<{ a: RentaFila[]; b: RentaFila[] | null } | null>(null)
  const [flujo, setFlujo] = useState<{ a: FlujoReal; b: FlujoReal | null } | null>(null)
  const [evo, setEvo] = useState<{ etiqueta: string; r: EstadoResultados }[] | null>(null)
  const [agrupar, setAgrupar] = useState('item')
  const [orden, setOrden] = useState<keyof RentaFila>('utilidad')
  const [top, setTop] = useState(0)
  const [cols, setCols] = useState<(keyof RentaFila)[]>(COL_INICIAL)
  const [cargando, setCargando] = useState(false)
  const { actual, antes } = rangosDe(per)
  const sucArg = todas ? suc || null : null
  const nomSuc = sucArg ? sucursales.find((s) => s.id === sucArg)?.nombre : todas ? 'Todas las sucursales' : sucursales.find((s) => s.id === perfil?.sucursal_id)?.nombre
  const lineas = [actual.etiqueta + (antes ? ` · comparado con ${antes.etiqueta === 'mismo periodo del año anterior' || antes.etiqueta === 'periodo anterior' ? antes.etiqueta + ` (${antes.desde.split('-').reverse().join('/')} al ${antes.hasta.split('-').reverse().join('/')})` : antes.etiqueta}` : ''), `Sucursal: ${nomSuc ?? '—'}`]

  const cargar = useCallback(async () => {
    setMsg(''); setCargando(true)
    try {
      const rpc = async <T,>(f: string, args: object) => { const { data, error } = await supabase.rpc(f, args); if (error) throw error; return data as T }
      const args = (r: { desde: string; hasta: string }) => ({ p_desde: r.desde, p_hasta: r.hasta, p_sucursal: sucArg })
      if (p === 'resultados') {
        const [a, b] = await Promise.all([rpc<EstadoResultados>('estado_resultados', args(actual)), antes ? rpc<EstadoResultados>('estado_resultados', args(antes)) : null])
        setEr({ a, b })
      } else if (p === 'rentabilidad') {
        const [a, b] = await Promise.all([rpc<RentaFila[]>('rentabilidad', { ...args(actual), p_agrupar: agrupar }), antes ? rpc<RentaFila[]>('rentabilidad', { ...args(antes), p_agrupar: agrupar }) : null])
        setRen({ a, b })
      } else if (p === 'flujo') {
        const [a, b] = await Promise.all([rpc<FlujoReal>('flujo_real', args(actual)), antes ? rpc<FlujoReal>('flujo_real', args(antes)) : null])
        setFlujo({ a, b })
      } else {
        // un estado de resultados por mes del periodo (máximo 12)
        const meses: string[] = []
        for (let d = new Date(actual.desde.slice(0, 7) + '-01T00:00:00Z'); d.toISOString().slice(0, 10) <= actual.hasta && meses.length < 12; d.setUTCMonth(d.getUTCMonth() + 1)) meses.push(d.toISOString().slice(0, 7))
        const rs = await Promise.all(meses.map((m) => { const r = rango('mensual', m); return rpc<EstadoResultados>('estado_resultados', args({ desde: r.desde < actual.desde ? actual.desde : r.desde, hasta: r.hasta > actual.hasta ? actual.hasta : r.hasta })).then((x) => ({ etiqueta: r.etiqueta, r: x })) }))
        setEvo(rs)
      }
    } catch (e) { setMsg(mensajeError(e)) } finally { setCargando(false) }
  }, [p, sucArg, actual.desde, actual.hasta, antes?.desde, antes?.hasta, agrupar])
  useEffect(() => { cargar() }, [cargar])

  // ---- Estado de resultados: filas comunes a pantalla, Excel y PDF
  const filasEr = (r: EstadoResultados) => [
    { t: 'Ventas (precio con impuestos)', v: n(r.ventas), nivel: 0 },
    { t: 'Del programa del gobierno', v: n(r.ventas_programa), nivel: 1 },
    { t: 'De clientes particulares', v: n(r.ventas_particular), nivel: 1 },
    { t: '− Devoluciones', v: -n(r.devoluciones), nivel: 0 },
    { t: `− IVA de las ventas con factura`, v: -n(r.iva), nivel: 0 },
    { t: `− IT de las ventas con factura`, v: -n(r.it), nivel: 0 },
    { t: 'VENTAS NETAS', v: n(r.ventas_netas), nivel: 2 },
    { t: '− Costo de los productos y repuestos', v: -n(r.costo_ventas), nivel: 0 },
    { t: 'UTILIDAD BRUTA', v: n(r.utilidad_bruta), nivel: 2 },
    ...r.gastos.map((g) => ({ t: `− ${g.grupo}`, v: -n(g.monto), nivel: 1 })),
    { t: '− Total gastos operativos', v: -n(r.gastos_total), nivel: 0 },
    { t: 'UTILIDAD OPERATIVA', v: n(r.utilidad_operativa), nivel: 3 },
  ]
  const valorEn = (r: EstadoResultados | null, t: string) => { if (!r) return null; const f = filasEr(r).find((x) => x.t === t); return f ? f.v : 0 }

  function excelEr() {
    if (!er) return
    descargarExcel(`Estado_de_resultados_${actual.desde}_${actual.hasta}`, [{ nombre: 'Estado de resultados', filas: filasEr(er.a).map((f) => {
      const b = valorEn(er.b, f.t), v = b == null ? null : variacion(f.v, b)
      return { Concepto: f.t, [actual.etiqueta]: f.v, ...(er.b ? { [antes!.etiqueta]: b, 'Variación Bs': v?.abs, 'Variación %': v?.pct } : {}) }
    }) }])
  }
  function pdfEr() {
    if (!er) return
    const head = ['Concepto', actual.etiqueta, ...(er.b ? [antes!.etiqueta, 'Variación', '%'] : [])]
    const fs = filasEr(er.a)
    descargarPdfReporte(`Estado_de_resultados_${actual.desde}`, 'Estado de resultados', lineas, [{
      columnas: head, negritas: fs.map((f, i) => f.nivel >= 2 ? i : -1).filter((i) => i >= 0),
      filas: fs.map((f) => { const b = valorEn(er.b, f.t), v = b == null ? null : variacion(f.v, b); return [f.t, bs(f.v), ...(er.b ? [bs(b), bs(v!.abs), v!.pct == null ? '—' : `${v!.pct} %`] : [])] }),
    }, { titulo: 'Indicadores', columnas: ['Indicador', 'Valor'], filas: [
      ['Margen bruto', er.a.margen_bruto == null ? '—' : `${er.a.margen_bruto} %`], ['Margen operativo', er.a.margen_operativo == null ? '—' : `${er.a.margen_operativo} %`],
      ['Punto de equilibrio (ventas netas necesarias)', er.a.punto_equilibrio == null ? '—' : bs(er.a.punto_equilibrio)], ['Órdenes / unidades vendidas', `${er.a.ordenes} / ${n(er.a.unidades)}`]] }],
      'Ventas: órdenes terminadas en el periodo. Gastos: lo pagado en el periodo (caja y banco), sin compras de mercadería ni pagos de impuestos. Los gastos generales se reparten entre sucursales con datos reales (Configuración).')
  }

  // ---- Rentabilidad / ranking
  const filasRen = [...(ren?.a ?? [])].sort((x, y) => n(y[orden]) - n(x[orden]))
  const visibles = top > 0 ? filasRen.slice(0, top) : filasRen
  const previo = (clave: string) => ren?.b?.find((x) => x.clave === clave) ?? null
  const colsSel = COLUMNAS.filter((c) => cols.includes(c.k))
  const tot = (k: keyof RentaFila) => visibles.reduce((a, x) => a + n(x[k]), 0)
  const totMargen = (num: keyof RentaFila) => { const vn = tot('ventas_netas'); return vn ? Math.round(tot(num) / vn * 1000) / 10 : null }
  const valTot = (c: typeof COLUMNAS[number]) => c.k === 'margen_bruto' ? totMargen('utilidad_bruta') : c.k === 'margen' ? totMargen('utilidad') : tot(c.k)
  const nomAgr = AGRUPAR.find((x) => x[0] === agrupar)?.[1] ?? ''
  function excelRen() {
    descargarExcel(`Rentabilidad_por_${agrupar}_${actual.desde}`, [{ nombre: 'Rentabilidad', filas: visibles.map((x, i) => ({
      Puesto: i + 1, [nomAgr]: x.nombre, ...(agrupar === 'item' ? { Tipo: x.clase === 'producto' ? 'Producto' : 'Servicio' } : {}),
      ...Object.fromEntries(colsSel.map((c) => [c.t, x[c.k] == null ? null : n(x[c.k])])),
      ...(ren?.b ? { [`Utilidad ${antes!.etiqueta}`]: previo(x.clave) ? n(previo(x.clave)!.utilidad) : null, 'Variación utilidad Bs': variacion(n(x.utilidad), n(previo(x.clave)?.utilidad)).abs } : {}),
    })) }])
  }
  function pdfRen() {
    descargarPdfReporte(`Rentabilidad_por_${agrupar}_${actual.desde}`, `Rentabilidad por ${nomAgr.toLowerCase()}`, lineas, [{
      columnas: ['#', nomAgr, ...colsSel.map((c) => c.t), ...(ren?.b ? ['Var. utilidad'] : [])], izquierda: 2,
      filas: visibles.map((x, i) => [i + 1, x.nombre, ...colsSel.map((c) => fmt(c, x[c.k])), ...(ren?.b ? [bs(variacion(n(x.utilidad), n(previo(x.clave)?.utilidad)).abs)] : [])]),
      total: ['', 'Total', ...colsSel.map((c) => fmt(c, valTot(c))), ...(ren?.b ? [''] : [])],
    }], 'Utilidad bruta = ventas netas (sin devoluciones ni impuestos) − costo. Gastos asignados = gastos operativos de la sucursal repartidos según las unidades vendidas. La suma de la utilidad después de gastos es igual a la utilidad operativa del estado de resultados.', colsSel.length > 7)
  }

  return (
    <>
      <div className="encabezado">
        <div><h1>Rentabilidad y reportes</h1><p>Estado de resultados, rentabilidad, rankings y flujo de dinero, con comparación de periodos</p></div>
      </div>
      <div className="pestanas">
        {([['resultados', 'Estado de resultados'], ['rentabilidad', 'Rentabilidad y rankings'], ['evolucion', 'Evolución por mes'], ['flujo', 'Flujo de dinero real']] as [Pestana, string][])
          .map(([k, t]) => <button key={k} className={p === k ? 'activa' : ''} onClick={() => setQs({ p: k })}>{t}</button>)}
      </div>
      <div className="tarjeta">
        <div className="filtros-rep">
          <ElegirPeriodo p={per} set={setPer} sinComparar={p === 'evolucion'} />
          {todas && <div className="campo"><label>Sucursal</label><select value={suc} onChange={(e) => setSuc(e.target.value)}><option value="">Todas</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>}
          {p === 'rentabilidad' && <>
            <div className="campo"><label>Agrupar por</label><select value={agrupar} onChange={(e) => setAgrupar(e.target.value)}>{AGRUPAR.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
            <div className="campo"><label>Ordenar (ranking) por</label><select value={orden} onChange={(e) => setOrden(e.target.value as keyof RentaFila)}>{COLUMNAS.map((c) => <option key={c.k} value={c.k}>{c.t}</option>)}</select></div>
            <div className="campo"><label>Mostrar</label><select value={top} onChange={(e) => setTop(Number(e.target.value))}><option value={0}>Todos</option><option value={5}>Los 5 primeros</option><option value={10}>Los 10 primeros</option><option value={20}>Los 20 primeros</option></select></div>
          </>}
        </div>
        {p === 'rentabilidad' && (
          <details style={{ marginBottom: 10 }}><summary style={{ cursor: 'pointer', fontWeight: 700 }}>Columnas del reporte ({colsSel.length})</summary>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 6 }}>
              {COLUMNAS.map((c) => <label key={c.k} style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 'auto' }} checked={cols.includes(c.k)} onChange={(e) => setCols(e.target.checked ? COLUMNAS.map((x) => x.k).filter((k) => k === c.k || cols.includes(k)) : cols.filter((k) => k !== c.k))} /> {c.t}</label>)}
            </div></details>
        )}
        {msg && <Aviso tipo="error">{msg}</Aviso>}
        {cargando && <div className="cargando">Calculando…</div>}

        {!cargando && p === 'resultados' && er && (
          <>
            <div className="tabla-env"><table className="er">
              <thead><tr><th>Concepto</th><th className="num">{actual.etiqueta}</th>{er.b && <><th className="num">{antes!.etiqueta}</th><th className="num">Variación</th></>}</tr></thead>
              <tbody>{filasEr(er.a).map((f) => {
                const b = valorEn(er.b, f.t)
                return (
                  <tr key={f.t} className={f.nivel === 3 ? 'total' : f.nivel === 2 ? 'sub' : f.nivel === 1 ? 'ind' : ''}>
                    <td>{f.t}</td><td className="num" style={f.nivel === 3 ? { color: f.v < 0 ? 'var(--rojo)' : 'var(--verde)' } : undefined}>{bs(f.v)}</td>
                    {er.b && <><td className="num">{bs(b)}</td><td className="num"><Variacion actual={f.v} antes={b} /></td></>}
                  </tr>
                )
              })}</tbody>
            </table></div>
            <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', marginTop: 12 }}>
              {[['Margen bruto', er.a.margen_bruto, er.b?.margen_bruto, true], ['Margen operativo', er.a.margen_operativo, er.b?.margen_operativo, true],
                ['Punto de equilibrio', er.a.punto_equilibrio, er.b?.punto_equilibrio, false], ['Órdenes', er.a.ordenes, er.b?.ordenes, null]].map(([t, v, b, pct]) => (
                <div key={String(t)} className="resumen-factura" style={{ display: 'block' }}>
                  <span className="ayuda">{String(t)}</span>
                  <div style={{ fontSize: 20, fontWeight: 800 }}>{v == null ? '—' : pct === true ? `${v} %` : pct === false ? bs(Number(v)) : String(v)}</div>
                  {b != null && v != null && pct !== null && <Variacion actual={Number(v)} antes={Number(b)} pct={pct === true} menosEsMejor={pct === false} />}
                </div>
              ))}
            </div>
            <p className="ayuda"><strong>Ventas</strong>: órdenes terminadas en el periodo. <strong>Impuestos</strong>: solo de las órdenes con factura (IVA e IT ya están dentro del precio). <strong>Gastos</strong>: lo pagado en el periodo por caja y banco, sin las compras de mercadería (esas entran como costo cuando se venden) ni los pagos de impuestos. <strong>Punto de equilibrio</strong>: ventas netas necesarias para cubrir los gastos con el margen actual.</p>
            <div className="acciones"><button className="sec" onClick={excelEr}>Descargar Excel</button><button className="sec" onClick={pdfEr}>Descargar PDF</button></div>
          </>
        )}

        {!cargando && p === 'rentabilidad' && ren && (
          <>
            <div className="tabla-env"><table>
              <thead><tr><th>#</th><th>{nomAgr}</th>{colsSel.map((c) => <th key={c.k} className="num">{c.t}</th>)}{ren.b && <th className="num">Utilidad vs {antes!.etiqueta}</th>}</tr></thead>
              <tbody>
                {visibles.length === 0 && <tr><td colSpan={colsSel.length + 3} className="vacio">Sin ventas en el periodo.</td></tr>}
                {visibles.map((x, i) => (
                  <tr key={x.clave}>
                    <td>{i + 1}</td>
                    <td><strong>{x.nombre}</strong>{agrupar === 'item' && x.clase && <> <span className="chip">{x.clase === 'producto' ? 'Producto' : 'Servicio'}</span></>}</td>
                    {colsSel.map((c) => <td key={c.k} className="num" style={(c.k === 'utilidad' || c.k === 'utilidad_bruta') && n(x[c.k]) < 0 ? { color: 'var(--rojo)', fontWeight: 700 } : c.k === 'utilidad' ? { fontWeight: 700 } : undefined}>{fmt(c, x[c.k])}</td>)}
                    {ren.b && <td className="num">{previo(x.clave) ? <Variacion actual={n(x.utilidad)} antes={n(previo(x.clave)!.utilidad)} /> : <span className="ayuda">nuevo</span>}</td>}
                  </tr>
                ))}
              </tbody>
              {visibles.length > 0 && <tfoot><tr style={{ fontWeight: 700 }}><td></td><td>Total{top ? ` (${visibles.length} primeros)` : ''}</td>{colsSel.map((c) => <td key={c.k} className="num">{fmt(c, valTot(c))}</td>)}{ren.b && <td></td>}</tr></tfoot>}
            </table></div>
            <p className="ayuda"><strong>Utilidad bruta</strong> = ventas netas − costo (sin gastos). <strong>Utilidad después de gastos</strong> = utilidad bruta − gastos operativos de la sucursal repartidos según las unidades vendidas (cada servicio cuenta 1; cada producto, su cantidad). Se muestran por separado para ver qué deja cada cosa antes y después de pagar el local, el personal y los demás gastos. En servicios, el costo incluye los repuestos usados en el trabajo.</p>
            <div className="acciones"><button className="sec" onClick={excelRen}>Descargar Excel</button><button className="sec" onClick={pdfRen}>Descargar PDF</button></div>
          </>
        )}

        {!cargando && p === 'evolucion' && evo && (
          <>
            <div className="tabla-env"><table>
              <thead><tr><th>Concepto</th>{evo.map((m) => <th key={m.etiqueta} className="num">{m.etiqueta}</th>)}<th className="num">Total</th></tr></thead>
              <tbody>{[['Ventas', 'ventas'], ['Devoluciones', 'devoluciones'], ['Impuestos', 'impuestos'], ['Ventas netas', 'ventas_netas'], ['Costo', 'costo_ventas'],
                ['Utilidad bruta', 'utilidad_bruta'], ['Gastos operativos', 'gastos_total'], ['Utilidad operativa', 'utilidad_operativa'], ['Órdenes', 'ordenes']].map(([t, k], i, arr) => {
                const vals = evo.map((m) => n(m.r[k as keyof EstadoResultados]))
                return (
                  <tr key={k} style={i === arr.length - 2 ? { fontWeight: 800 } : k === 'utilidad_bruta' || k === 'ventas_netas' ? { fontWeight: 700 } : undefined}>
                    <td>{t}</td>
                    {vals.map((v, j) => <td key={j} className="num" style={k === 'utilidad_operativa' && v < 0 ? { color: 'var(--rojo)' } : undefined}>
                      {k === 'ordenes' ? v : bs(v)}{j > 0 && k !== 'ordenes' && <div><Variacion actual={v} antes={vals[j - 1]} menosEsMejor={k === 'gastos_total' || k === 'costo_ventas' || k === 'devoluciones'} /></div>}</td>)}
                    <td className="num"><strong>{k === 'ordenes' ? vals.reduce((a, b) => a + b, 0) : bs(vals.reduce((a, b) => a + b, 0))}</strong></td>
                  </tr>
                )
              })}</tbody>
            </table></div>
            <p className="ayuda">Cada columna es un mes del periodo elegido (trimestre, semestre o año) y la flecha compara con el mes anterior.</p>
            <div className="acciones">
              <button className="sec" onClick={() => descargarExcel(`Evolucion_${actual.desde}_${actual.hasta}`, [{ nombre: 'Evolución', filas: evo.map((m) => ({ Mes: m.etiqueta, Ventas: n(m.r.ventas), Devoluciones: n(m.r.devoluciones), Impuestos: n(m.r.impuestos), 'Ventas netas': n(m.r.ventas_netas), Costo: n(m.r.costo_ventas), 'Utilidad bruta': n(m.r.utilidad_bruta), Gastos: n(m.r.gastos_total), 'Utilidad operativa': n(m.r.utilidad_operativa), Órdenes: m.r.ordenes })) }])}>Descargar Excel</button>
              <button className="sec" onClick={() => descargarPdfReporte(`Evolucion_${actual.desde}`, 'Evolución por mes', lineas, [{ columnas: ['Mes', 'Ventas netas', 'Costo', 'Utilidad bruta', 'Gastos', 'Utilidad operativa', 'Órdenes'],
                filas: evo.map((m) => [m.etiqueta, bs(m.r.ventas_netas), bs(m.r.costo_ventas), bs(m.r.utilidad_bruta), bs(m.r.gastos_total), bs(m.r.utilidad_operativa), m.r.ordenes]) }])}>Descargar PDF</button>
            </div>
          </>
        )}

        {!cargando && p === 'flujo' && flujo && (
          <>
            <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(340px,1fr))' }}>
              {(['entradas', 'salidas'] as const).map((lado) => (
                <div key={lado}>
                  <h2>{lado === 'entradas' ? 'Entró' : 'Salió'}</h2>
                  <table className="er"><tbody>
                    {flujo.a[lado].length === 0 && <tr><td className="ayuda">Nada en el periodo.</td></tr>}
                    {flujo.a[lado].map((x) => { const b = flujo.b?.[lado].find((y) => y.concepto === x.concepto)?.monto ?? (flujo.b ? 0 : null)
                      return <tr key={x.concepto}><td>{x.concepto}</td><td className="num">{bs(x.monto)}</td>{flujo.b && <td className="num"><Variacion actual={n(x.monto)} antes={n(b)} menosEsMejor={lado === 'salidas'} /></td>}</tr> })}
                    <tr className="total"><td>Total</td><td className="num">{bs(lado === 'entradas' ? flujo.a.total_entradas : flujo.a.total_salidas)}</td>{flujo.b && <td className="num"><Variacion actual={n(lado === 'entradas' ? flujo.a.total_entradas : flujo.a.total_salidas)} antes={n(lado === 'entradas' ? flujo.b.total_entradas : flujo.b.total_salidas)} menosEsMejor={lado === 'salidas'} /></td>}</tr>
                  </tbody></table>
                </div>
              ))}
            </div>
            <p style={{ fontSize: 18, fontWeight: 800 }}>Resultado del periodo: <span style={{ color: n(flujo.a.neto) < 0 ? 'var(--rojo)' : 'var(--verde)' }}>{bs(flujo.a.neto)}</span> {flujo.b && <Variacion actual={n(flujo.a.neto)} antes={n(flujo.b.neto)} />}</p>
            <p className="ayuda">Es el dinero que realmente entró y salió (cobros, pagos del programa, pagos a proveedores, gastos, sueldos e impuestos), no la ganancia. Para lo que viene en las próximas semanas, mira <strong>Flujo de caja</strong>.</p>
            <div className="acciones">
              <button className="sec" onClick={() => descargarExcel(`Flujo_real_${actual.desde}`, [{ nombre: 'Entradas', filas: flujo.a.entradas.map((x) => ({ Concepto: x.concepto, Monto: n(x.monto) })) }, { nombre: 'Salidas', filas: flujo.a.salidas.map((x) => ({ Concepto: x.concepto, Monto: n(x.monto) })) }])}>Descargar Excel</button>
              <button className="sec" onClick={() => descargarPdfReporte(`Flujo_real_${actual.desde}`, 'Flujo de dinero real', lineas, [
                { titulo: 'Entradas', columnas: ['Concepto', 'Monto'], filas: flujo.a.entradas.map((x) => [x.concepto, bs(x.monto)]), total: ['Total', bs(flujo.a.total_entradas)] },
                { titulo: 'Salidas', columnas: ['Concepto', 'Monto'], filas: flujo.a.salidas.map((x) => [x.concepto, bs(x.monto)]), total: ['Total', bs(flujo.a.total_salidas)] },
                { columnas: ['Resultado del periodo', bs(flujo.a.neto)], filas: [] }])}>Descargar PDF</button>
            </div>
          </>
        )}
      </div>
    </>
  )
}
