import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, hoyISO, mensajeError } from '../../lib/formato'
import { descargarExcel, nombreMes } from '../../lib/excel'
// el PDF se arma con una librería grande: se descarga solo al pulsar el botón
const descargarPdfReunion = async (...a: Parameters<typeof import('../../lib/pdfReunion').descargarPdfReunion>) => (await import('../../lib/pdfReunion')).descargarPdfReunion(...a)
import Aviso from '../../components/Aviso'
import type { CobroPrograma, Producto, ResumenReunion } from '../../types'

const finMes = (m: string) => { const [a, b] = m.split('-').map(Number); return new Date(Date.UTC(a, b, 0)).toISOString().slice(0, 10) }
const n2 = (x: unknown) => Math.round(Number(x ?? 0) * 100) / 100

export default function Reportes() {
  const { esSocio, puede } = useAuth()
  const [p, setP] = useState<'reunion' | 'descargas'>(esSocio ? 'reunion' : 'descargas')
  const [mes, setMes] = useState(hoyISO().slice(0, 7))
  const [suc, setSuc] = useState('')
  const [r, setR] = useState<ResumenReunion | null>(null)
  const [cargando, setCargando] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const { sucursales } = useAuth()
  const desde = mes + '-01', hasta = finMes(mes)
  const err = (e: unknown) => setMsg({ t: 'error', m: mensajeError(e) })

  const cargar = useCallback(async () => {
    if (!esSocio || p !== 'reunion') return
    setCargando(true); setR(null)
    const { data, error } = await supabase.rpc('resumen_reunion', { p_mes: desde })
    setCargando(false)
    if (error) return err(error)
    setR(data as ResumenReunion)
  }, [esSocio, p, desde])
  useEffect(() => { cargar() }, [cargar])

  async function rep(nombre: string, f: () => Promise<void>) {
    setMsg(null)
    try { await f(); setMsg({ t: 'ok', m: `${nombre} descargado.` }) } catch (e) { err(e) }
  }
  const args = { p_sucursal: suc || null, p_desde: desde, p_hasta: hasta }
  const nomSuc = suc ? sucursales.find((s) => s.id === suc)?.nombre ?? '' : 'ambas'

  const REPORTES = [
    { k: 'ventas', t: 'Ventas por servicio y técnico', d: 'Cada orden terminada del mes con su precio, productos, mano de obra, ganancia y técnico; más los totales por servicio y por técnico.', ver: esSocio,
      f: async () => {
        const { data, error } = await supabase.rpc('ordenes_con_ganancia', args); if (error) throw error
        const o = (data as { numero: number; fecha: string; sucursal: string; placa: string | null; cliente: string | null; servicios: string | null; es_programa: boolean; precio: number; repuestos: number; mano_obra: number; ganancia: number; tecnico: string | null }[]) ?? []
        const porTec = new Map<string, { n: number; v: number; g: number }>()
        o.forEach((x) => { const k = x.tecnico ?? 'Sin técnico'; const a = porTec.get(k) ?? { n: 0, v: 0, g: 0 }; porTec.set(k, { n: a.n + 1, v: a.v + Number(x.precio), g: a.g + Number(x.ganancia) }) })
        const { data: s } = await supabase.rpc('ganancia_por_servicio', args)
        descargarExcel(`Ventas_${mes}_${nomSuc}`, [
          { nombre: 'Órdenes', filas: o.map((x) => ({ 'N°': x.numero, Terminada: x.fecha?.slice(0, 10), Sucursal: x.sucursal, Placa: x.placa ?? '', Cliente: x.cliente ?? '', Servicios: x.servicios ?? '', Programa: x.es_programa ? 'Sí' : 'No', Técnico: x.tecnico ?? '', Precio: n2(x.precio), Productos: n2(x.repuestos), 'Mano de obra': n2(x.mano_obra), Ganancia: n2(x.ganancia) })) },
          { nombre: 'Por servicio', filas: ((s as { servicio: string; cantidad: number; ingresos: number; repuestos: number; mano_obra: number; ganancia: number }[]) ?? []).map((x) => ({ Servicio: x.servicio, Cantidad: Number(x.cantidad), Ingresos: n2(x.ingresos), Productos: n2(x.repuestos), 'Mano de obra': n2(x.mano_obra), Ganancia: n2(x.ganancia) })) },
          { nombre: 'Por técnico', filas: [...porTec.entries()].map(([k, v]) => ({ Técnico: k, Órdenes: v.n, Vendido: n2(v.v), Ganancia: n2(v.g) })) },
        ])
      } },
    { k: 'gastos', t: 'Gastos del mes', d: 'Todos los gastos: caja chica, pagos de caja, pagos a proveedores, gastos fijos, sueldos y adelantos pagados del banco; con su grupo y concepto.', ver: esSocio,
      f: async () => {
        const { data, error } = await supabase.rpc('gastos_del_periodo', args); if (error) throw error
        const g = (data as { fecha: string; sucursal: string; origen: string; grupo: string | null; concepto: string | null; detalle: string | null; monto: number }[]) ?? []
        const porGrupo = new Map<string, number>(); g.forEach((x) => porGrupo.set(x.grupo ?? 'Sin clasificar', (porGrupo.get(x.grupo ?? 'Sin clasificar') ?? 0) + Number(x.monto)))
        descargarExcel(`Gastos_${mes}_${nomSuc}`, [
          { nombre: 'Detalle', filas: g.map((x) => ({ Fecha: x.fecha, Sucursal: x.sucursal, 'De dónde': x.origen, Grupo: x.grupo ?? '', Concepto: x.concepto ?? '', Detalle: x.detalle ?? '', Monto: n2(x.monto) })) },
          { nombre: 'Por grupo', filas: [...porGrupo.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ Grupo: k, Monto: n2(v) })) },
        ])
      } },
    { k: 'programa', t: 'Estado del programa', d: 'Órdenes enviadas al programa: fecha de envío, días esperando, observaciones y pagos.', ver: puede('programa'),
      f: async () => {
        const { data, error } = await supabase.rpc('programa_lista', { p_sucursal: suc || null }); if (error) throw error
        descargarExcel(`Programa_${hoyISO()}`, [{ nombre: 'Programa', filas: ((data as CobroPrograma[]) ?? []).map((c) => ({ Orden: c.numero, Sucursal: c.sucursal, Placa: c.placa ?? '', Cliente: c.cliente ?? '', Servicios: c.servicios ?? '', 'Enviada el': c.fecha_envio, Días: c.dias, Estado: c.estado, Observación: c.observacion ?? '', Monto: n2(c.monto), 'Pagado el': c.fecha_pago ?? '', 'Monto pagado': c.monto_pagado === null ? '' : n2(c.monto_pagado) })) }])
      } },
    { k: 'inventario', t: 'Inventario valorizado', d: 'Stock de cada producto por sucursal, multiplicado por su costo.', ver: puede('inventario'),
      f: async () => {
        const [{ data: pr }, { data: st }] = await Promise.all([supabase.from('productos').select('*').order('nombre'), supabase.from('stock').select('*')])
        const sucs = sucursales.filter((s) => (!suc || s.id === suc))
        const filas = ((pr as Producto[]) ?? []).map((x) => {
          const f: Record<string, unknown> = { Código: x.codigo, Producto: x.nombre, Categoría: x.categoria ?? '', Costo: n2(x.costo) }
          let tot = 0
          sucs.forEach((s) => { const c = Number((st ?? []).find((y) => y.producto_id === x.id && y.sucursal_id === s.id)?.cantidad ?? 0); f[`Stock ${s.nombre}`] = c; f[`Valor ${s.nombre}`] = n2(Math.max(c, 0) * Number(x.costo)); tot += Math.max(c, 0) * Number(x.costo) })
          f['Valor total'] = n2(tot); return f
        })
        descargarExcel(`Inventario_${hoyISO()}`, [{ nombre: 'Inventario', filas }])
      } },
    { k: 'cierres', t: 'Cierres de caja del mes', d: 'Cada cierre diario: esperado, contado, diferencia, saldo QR, quién firmó.', ver: esSocio,
      f: async () => {
        let q = supabase.from('cierres_caja').select('*, sucursales(nombre)').gte('fecha', desde).lte('fecha', hasta).order('fecha')
        if (suc) q = q.eq('sucursal_id', suc)
        const { data, error } = await q; if (error) throw error
        descargarExcel(`Cierres_${mes}_${nomSuc}`, [{ nombre: 'Cierres', filas: ((data as unknown as Record<string, unknown>[]) ?? []).map((c) => ({ Fecha: c.fecha, Sucursal: (c.sucursales as { nombre: string } | null)?.nombre ?? '', 'Efectivo esperado': n2(c.esperado), Contado: n2(c.contado), Diferencia: n2(c.diferencia), 'Saldo QR': n2(c.qr_esperado), 'QR banco': c.qr_banco === null ? '' : n2(c.qr_banco), Explicación: c.explicacion ?? '', Estado: c.estado === 'cerrado' ? 'Cerrado' : c.estado === 'devuelto' ? 'Devuelto' : 'Falta firma del socio' })) }])
      } },
  ].filter((x) => x.ver)

  const S = r?.sucursales ?? []
  return (
    <>
      <div className="encabezado">
        <div><h1>Reportes</h1><p>Resumen para la reunión mensual de socios y reportes para descargar</p></div>
        <div className="acciones" style={{ marginTop: 0, alignItems: 'center' }}>
          <input type="month" value={mes} max={hoyISO().slice(0, 7)} onChange={(e) => setMes(e.target.value || hoyISO().slice(0, 7))} style={{ width: 'auto' }} aria-label="Mes" />
          {p === 'descargas' && esSocio && <select value={suc} onChange={(e) => setSuc(e.target.value)} style={{ width: 'auto' }}><option value="">Las dos sucursales</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="pestanas">
        {esSocio && <button className={p === 'reunion' ? 'activa' : ''} onClick={() => setP('reunion')}>Reunión de socios</button>}
        <button className={p === 'descargas' ? 'activa' : ''} onClick={() => setP('descargas')}>Descargar reportes</button>
      </div>

      {p === 'reunion' && esSocio && (cargando || !r ? <div className="cargando">Preparando el resumen de {nombreMes(mes)}…</div> : <>
        <div className="acciones" style={{ marginTop: 0, marginBottom: 12 }}>
          <button onClick={() => rep('Resumen en PDF', () => descargarPdfReunion(mes, r))}>Descargar PDF para la reunión</button>
          <button className="sec" onClick={() => rep('Resumen en Excel', async () => descargarExcel(`Reunion_${mes}`, [
            { nombre: 'Sucursales', filas: S.map((s) => ({ Sucursal: s.sucursal, Vendido: n2(s.ventas), 'Meta ventas': n2(s.meta_ventas), Ganancia: n2(s.ganancia), 'Gastos fijos': n2(s.gasto_fijo), Resultado: n2(s.resultado), Mantenimientos: s.mantenimientos, 'Meta mant.': s.meta_mant, 'Días trabajados': s.dias_trabajados, 'Días que cubrieron': s.dias_cubiertos, 'Diferencias de caja': n2(s.dif_caja), 'Faltante inventario': s.faltante_inventario === null ? '' : n2(s.faltante_inventario), 'Clientes avisados': s.avisos.vehiculos, Volvieron: s.avisos.volvieron })) },
            { nombre: 'Por servicio', filas: r.servicios.map((x) => ({ Servicio: x.servicio, Cantidad: Number(x.cantidad), Ingresos: n2(x.ingresos), Productos: n2(x.repuestos), 'Mano de obra': n2(x.mano_obra), Ganancia: n2(x.ganancia) })) },
            { nombre: 'Gastos', filas: r.gastos.map((g) => ({ Grupo: g.grupo, Monto: n2(g.monto) })) },
          ]))}>Excel</button>
        </div>
        <div className="tarjeta">
          <h2>Resultado de {nombreMes(mes)}{r.hasta < hasta && <span className="ayuda" style={{ fontWeight: 400 }}> · hasta el {r.hasta.split('-').reverse().join('/')}</span>}</h2>
          <div className="tabla-env"><table>
            <thead><tr><th>Indicador</th>{S.map((s) => <th key={s.sucursal} className="num">{s.sucursal}</th>)}<th className="num">Total</th></tr></thead>
            <tbody>
              {([
                ['Vendido', (s) => bs(s.ventas), bs(S.reduce((a, s) => a + Number(s.ventas), 0))],
                ['Meta de ventas · avance', (s) => s.meta_ventas ? `${bs(s.meta_ventas)} · ${Math.round(Number(s.ventas) / Number(s.meta_ventas) * 100)}%` : 'sin meta', ''],
                ['Ganancia de las órdenes', (s) => bs(s.ganancia), bs(S.reduce((a, s) => a + Number(s.ganancia), 0))],
                ['Gastos fijos', (s) => bs(s.gasto_fijo), bs(S.reduce((a, s) => a + Number(s.gasto_fijo), 0))],
                ['Resultado del mes', (s) => <strong style={{ color: Number(s.resultado) < 0 ? 'var(--rojo)' : 'var(--verde)' }}>{bs(s.resultado)}</strong>, <strong>{bs(S.reduce((a, s) => a + Number(s.resultado), 0))}</strong>],
                ['Mantenimientos (meta)', (s) => `${s.mantenimientos}${s.meta_mant ? ` (${s.meta_mant})` : ''}`, String(S.reduce((a, s) => a + Number(s.mantenimientos), 0))],
                ['Días que cubrieron los gastos', (s) => `${s.dias_cubiertos} de ${s.dias_trabajados}`, ''],
                ['Diferencias de caja', (s) => <span style={{ color: Number(s.dif_caja) ? 'var(--rojo)' : undefined }}>{bs(s.dif_caja)} ({s.cierres_con_dif})</span>, ''],
                ['Faltante del último conteo', (s) => s.faltante_inventario === null ? 'sin conteo' : bs(s.faltante_inventario), ''],
                ['Clientes avisados / volvieron', (s) => `${s.avisos.vehiculos} / ${s.avisos.volvieron}`, ''],
              ] as [string, (s: ResumenReunion['sucursales'][number]) => React.ReactNode, React.ReactNode][]).map(([t, f, tot]) => (
                <tr key={t}><td>{t}</td>{S.map((s) => <td key={s.sucursal} className="num">{f(s)}</td>)}<td className="num">{tot}</td></tr>
              ))}
            </tbody>
          </table></div>
        </div>
        <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(340px,1fr))' }}>
          <div className="tarjeta" style={{ marginBottom: 0 }}><h2>Ganancia por servicio</h2>
            <table><tbody>{r.servicios.map((x) => <tr key={x.servicio}><td>{x.servicio} <span className="ayuda">({x.cantidad})</span></td><td className="num">{bs(x.ganancia)}</td></tr>)}</tbody></table>
            {!r.servicios.length && <p className="ayuda">Sin órdenes terminadas.</p>}</div>
          <div className="tarjeta" style={{ marginBottom: 0 }}><h2>Gastos por grupo</h2>
            <table><tbody>{r.gastos.map((g) => <tr key={g.grupo}><td>{g.grupo}</td><td className="num">{bs(g.monto)}</td></tr>)}</tbody></table>
            {!r.gastos.length && <p className="ayuda">Sin gastos registrados.</p>}</div>
          <div className="tarjeta" style={{ marginBottom: 0 }}><h2>Dinero</h2>
            <table><tbody>
              <tr><td>Por cobrar al programa</td><td className="num">{bs(r.programa.por_cobrar)}</td></tr>
              <tr><td className="ayuda">Días promedio · más de 30 días</td><td className="num">{r.programa.dias_promedio} · {r.programa.mas_30}</td></tr>
              <tr><td>Saldo de hoy (bancos + cajas)</td><td className="num">{bs(r.flujo.saldo_inicial)}</td></tr>
            </tbody></table>
            <Link to="/flujo">Ver el flujo de las próximas 4 semanas →</Link></div>
        </div>
      </>)}

      {p === 'descargas' && (
        <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
          {REPORTES.map((x) => (
            <div key={x.k} className="tarjeta" style={{ marginBottom: 0 }}>
              <h2>{x.t}</h2><p className="ayuda">{x.d}</p>
              <button onClick={() => rep(x.t, x.f)}>Descargar Excel</button>
            </div>
          ))}
          <div className="tarjeta" style={{ marginBottom: 0 }}><h2>Cierre diario y caja chica (PDF)</h2><p className="ayuda">Se descargan desde Caja: en "Cierre del día" (PDF de cada cierre) y en "Caja chica" (rendición antes de reponer).</p><Link className="boton sec" to="/caja">Ir a Caja</Link></div>
          {esSocio && <div className="tarjeta" style={{ marginBottom: 0 }}><h2>Planilla de sueldos (PDF)</h2><p className="ayuda">Se descarga desde Personal › Sueldos de fin de mes, con columna para firmar.</p><Link className="boton sec" to="/personal">Ir a Personal</Link></div>}
        </div>
      )}
    </>
  )
}
