import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { useGastos } from '../../hooks/useGastos'
import { bs, fecha, hoyISO, mensajeError } from '../../lib/formato'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ElegirGasto from '../../components/ElegirGasto'
import Semaforo from '../../components/Semaforo'
import type { GastoFijo, PuntoEquilibrio, Servicio } from '../../types'

type Pestana = 'hoy' | 'ganancia' | 'gastos' | 'mano'
type Msg = { t: 'ok' | 'error'; m: string } | null

const mesActual = () => hoyISO().slice(0, 7)
const finDeMes = (m: string) => { const [a, b] = m.split('-').map(Number); return new Date(Date.UTC(a, b, 0)).toISOString().slice(0, 10) }
const diaAntes = (f: string) => { const d = new Date(f + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10) }

export default function Costos() {
  const [params, setParams] = useSearchParams()
  const p = (params.get('p') as Pestana) || 'hoy'
  const [msg, setMsg] = useState<Msg>(null)
  const ir = (x: Pestana) => { setMsg(null); setParams({ p: x }) }
  const avisar = (m: Msg) => { setMsg(m); window.scrollTo(0, 0) }
  return (
    <>
      <div className="encabezado"><div><h1>Costos y ganancia</h1><p>Solo socios · ¿cada día cubrimos los gastos?</p></div></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="pestanas">
        {([['hoy', 'Hoy'], ['ganancia', 'Ganancia del mes'], ['gastos', 'Gastos fijos'], ['mano', 'Mano de obra y días']] as [Pestana, string][]).map(([k, t]) =>
          <button key={k} className={p === k ? 'activa' : ''} onClick={() => ir(k)}>{t}</button>)}
      </div>
      {p === 'hoy' && <Hoy />}
      {p === 'ganancia' && <Ganancia />}
      {p === 'gastos' && <GastosFijos onMsg={avisar} />}
      {p === 'mano' && <ManoObra onMsg={avisar} />}
    </>
  )
}

/** Semáforo de cada sucursal para una fecha */
function Hoy() {
  const { sucursales } = useAuth()
  const [dia, setDia] = useState(hoyISO())
  const [puntos, setPuntos] = useState<PuntoEquilibrio[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!sucursales.length) return
    setPuntos(null)
    Promise.all(sucursales.map((s) => supabase.rpc('punto_equilibrio', { p_sucursal: s.id, p_fecha: dia })))
      .then((r) => {
        const e = r.find((x) => x.error)
        if (e?.error) setError(mensajeError(e.error))
        setPuntos(r.map((x) => x.data as PuntoEquilibrio).filter(Boolean))
      })
  }, [sucursales, dia])
  const total = puntos && puntos.length > 1 ? {
    gasto: puntos.reduce((a, x) => a + Number(x.gasto_dia), 0), ganancia: puntos.reduce((a, x) => a + Number(x.ganancia_hoy), 0),
    mant: puntos.reduce((a, x) => a + Number(x.mant_hoy), 0), ventas: puntos.reduce((a, x) => a + Number(x.ventas_hoy), 0),
  } : null
  return (
    <>
      <div className="acciones" style={{ marginTop: 0, marginBottom: 12, alignItems: 'center' }}>
        <label style={{ fontWeight: 700 }}>Día</label>
        <input type="date" value={dia} max={hoyISO()} onChange={(e) => setDia(e.target.value || hoyISO())} style={{ width: 'auto' }} />
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {!puntos ? <div className="cargando">Calculando…</div> : (
        <>
          <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(340px,1fr))', marginBottom: 16 }}>
            {puntos.map((d) => <Semaforo key={d.sucursal_id} d={d} />)}
          </div>
          {total && (
            <div className="grilla" style={{ marginBottom: 16 }}>
              <div className="indicador"><div className="etq">Total mantenimientos del día</div><div className="valor">{total.mant}</div></div>
              <div className="indicador"><div className="etq">Total vendido (órdenes terminadas)</div><div className="valor">{bs(total.ventas)}</div></div>
              <div className="indicador"><div className="etq">Ganancia del día</div><div className="valor" style={{ color: total.ganancia >= total.gasto ? 'var(--verde)' : 'var(--rojo)' }}>{bs(total.ganancia)}</div></div>
              <div className="indicador"><div className="etq">Gasto fijo del día (las dos)</div><div className="valor">{bs(total.gasto)}</div></div>
            </div>
          )}
          <div className="tarjeta">
            <h2>Cómo se calcula</h2>
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
              <li><strong>Ganancia de una orden</strong> = precio − costo de los productos (usados y vendidos) − mano de obra de sus servicios.</li>
              <li><strong>Gasto fijo del día</strong> = gastos fijos del mes de la sucursal (más su parte de los gastos generales) ÷ días trabajados al mes.</li>
              <li><strong>Mínimo de mantenimientos</strong> = gasto fijo del día ÷ ganancia promedio de un mantenimiento.</li>
              <li>Cuenta cada orden el día que se marcó como <strong>terminada</strong>. Las anuladas no cuentan.</li>
            </ul>
          </div>
        </>
      )}
    </>
  )
}

interface FilaServ { servicio: string; cantidad: number; ingresos: number; repuestos: number; mano_obra: number; ganancia: number }
interface FilaOrden { id: string; numero: number; fecha: string; sucursal: string; placa: string | null; cliente: string | null; servicios: string | null; es_programa: boolean; precio: number; repuestos: number; mano_obra: number; ganancia: number; tecnico: string | null }

function Ganancia() {
  const { sucursales } = useAuth()
  const [mes, setMes] = useState(mesActual())
  const [suc, setSuc] = useState('')
  const [serv, setServ] = useState<FilaServ[] | null>(null)
  const [ords, setOrds] = useState<FilaOrden[]>([])
  const [fijos, setFijos] = useState<GastoFijo[]>([])
  const [error, setError] = useState('')
  const desde = mes + '-01', hasta = finDeMes(mes)

  useEffect(() => {
    setServ(null); setError('')
    const args = { p_sucursal: suc || null, p_desde: desde, p_hasta: hasta }
    Promise.all([
      supabase.rpc('ganancia_por_servicio', args), supabase.rpc('ordenes_con_ganancia', args),
      supabase.from('gastos_fijos').select('*').lte('vigente_desde', hasta),
    ]).then(([a, b, c]) => {
      if (a.error || b.error) setError(mensajeError(a.error ?? b.error))
      setServ((a.data as FilaServ[]) ?? []); setOrds((b.data as FilaOrden[]) ?? [])
      setFijos(((c.data as GastoFijo[]) ?? []).filter((g) => !g.vigente_hasta || g.vigente_hasta >= desde))
    })
  }, [suc, desde, hasta])

  const activas = sucursales.length || 1
  const gastoMes = fijos.reduce((a, g) => a + (g.sucursal_id === null ? Number(g.monto_mensual) / (suc ? activas : 1) : (!suc || g.sucursal_id === suc) ? Number(g.monto_mensual) : 0), 0)
  const t = (serv ?? []).reduce((a, x) => ({ c: a.c + Number(x.cantidad), i: a.i + Number(x.ingresos), r: a.r + Number(x.repuestos), m: a.m + Number(x.mano_obra), g: a.g + Number(x.ganancia) }), { c: 0, i: 0, r: 0, m: 0, g: 0 })

  return (
    <>
      <div className="acciones" style={{ marginTop: 0, marginBottom: 12, alignItems: 'center' }}>
        <label style={{ fontWeight: 700 }}>Mes</label>
        <input type="month" value={mes} max={mesActual()} onChange={(e) => setMes(e.target.value || mesActual())} style={{ width: 'auto' }} />
        <select value={suc} onChange={(e) => setSuc(e.target.value)} style={{ width: 'auto', fontWeight: 700 }}>
          <option value="">Las dos sucursales</option>
          {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
        </select>
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {!serv ? <div className="cargando">Calculando…</div> : (
        <>
          <div className="grilla" style={{ marginBottom: 16 }}>
            <div className="indicador"><div className="etq">Vendido (órdenes terminadas)</div><div className="valor">{bs(t.i)}</div></div>
            <div className="indicador"><div className="etq">Ganancia de las órdenes</div><div className="valor">{bs(t.g)}</div></div>
            <div className="indicador"><div className="etq">Gastos fijos del mes</div><div className="valor">{bs(gastoMes)}</div></div>
            <div className="indicador"><div className="etq">Resultado del mes</div><div className="valor" style={{ color: t.g - gastoMes >= 0 ? 'var(--verde)' : 'var(--rojo)' }}>{bs(t.g - gastoMes)}</div></div>
          </div>
          <div className="tarjeta">
            <h2>Ganancia por servicio</h2>
            <div className="tabla-env"><table>
              <thead><tr><th>Servicio</th><th className="num">Cantidad</th><th className="num">Ingresos</th><th className="num">Productos</th><th className="num">Mano de obra</th><th className="num">Ganancia</th><th className="num">Por unidad</th></tr></thead>
              <tbody>
                {serv.length === 0 && <tr><td colSpan={7} className="ayuda">No hay órdenes terminadas en este mes.</td></tr>}
                {serv.map((x) => (
                  <tr key={x.servicio}>
                    <td>{x.servicio}</td><td className="num">{x.cantidad}</td><td className="num">{bs(x.ingresos)}</td><td className="num">{bs(x.repuestos)}</td>
                    <td className="num">{bs(x.mano_obra)}</td><td className="num" style={{ fontWeight: 700, color: Number(x.ganancia) < 0 ? 'var(--rojo)' : undefined }}>{bs(x.ganancia)}</td>
                    <td className="num">{Number(x.cantidad) ? bs(Number(x.ganancia) / Number(x.cantidad)) : '—'}</td>
                  </tr>
                ))}
              </tbody>
              {serv.length > 0 && <tfoot><tr style={{ fontWeight: 700 }}><td>Total</td><td></td><td className="num">{bs(t.i)}</td><td className="num">{bs(t.r)}</td><td className="num">{bs(t.m)}</td><td className="num">{bs(t.g)}</td><td></td></tr></tfoot>}
            </table></div>
            <p className="ayuda">Los productos usados en una orden con varios servicios se reparten entre ellos según su precio.</p>
          </div>
          <div className="tarjeta">
            <h2>Órdenes del mes ({ords.length})</h2>
            <div className="tabla-env"><table>
              <thead><tr><th>N°</th><th>Terminada</th>{!suc && <th>Sucursal</th>}<th>Placa / cliente</th><th>Servicios</th><th>Técnico</th><th className="num">Precio</th><th className="num">Productos</th><th className="num">Mano de obra</th><th className="num">Ganancia</th></tr></thead>
              <tbody>
                {ords.map((o) => (
                  <tr key={o.id}>
                    <td><Link to={`/ordenes/${o.id}`}>{o.numero}</Link></td><td>{fecha(o.fecha)}</td>{!suc && <td>{o.sucursal}</td>}
                    <td><strong>{o.placa ?? ''}</strong> {o.cliente}</td>
                    <td>{o.servicios}{o.es_programa && <> <span className="chip amarillo">programa</span></>}</td><td>{o.tecnico ?? '—'}</td>
                    <td className="num">{bs(o.precio)}</td><td className="num">{bs(o.repuestos)}</td><td className="num">{bs(o.mano_obra)}</td>
                    <td className="num" style={{ fontWeight: 700, color: Number(o.ganancia) < 0 ? 'var(--rojo)' : undefined }}>{bs(o.ganancia)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        </>
      )}
    </>
  )
}

export function GastosFijos({ onMsg }: { onMsg: (m: Msg) => void }) {
  const { sucursales, nombreSucursal } = useAuth()
  const { etiqueta } = useGastos()
  const [lista, setLista] = useState<GastoFijo[]>([])
  const [verAnt, setVerAnt] = useState(false)
  const [f, setF] = useState<(Partial<GastoFijo> & { monto?: string; original?: GastoFijo }) | null>(null)
  const [baja, setBaja] = useState<{ g: GastoFijo; hasta: string } | null>(null)
  const hoy = hoyISO()

  const cargar = useCallback(async () => {
    const { data } = await supabase.from('gastos_fijos').select('*').order('vigente_desde', { ascending: false })
    setLista((data as GastoFijo[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const vigente = (g: GastoFijo) => g.vigente_desde <= hoy && (!g.vigente_hasta || g.vigente_hasta >= hoy)
  const futuro = (g: GastoFijo) => g.vigente_desde > hoy
  const visibles = lista.filter((g) => verAnt || vigente(g) || futuro(g))
  const grupos = useMemo(() => [{ id: null as string | null, nombre: 'Generales (se reparten entre las sucursales)' }, ...sucursales.map((s) => ({ id: s.id as string | null, nombre: s.nombre }))], [sucursales])
  const totalVig = (id: string | null) => lista.filter((g) => g.sucursal_id === id && vigente(g)).reduce((a, g) => a + Number(g.monto_mensual), 0)
  const generales = totalVig(null)

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const monto = Number(f!.monto)
    if (!(monto > 0)) return onMsg({ t: 'error', m: 'Escribe el monto mensual' })
    const datos = { sucursal_id: f!.sucursal_id || null, concepto_id: f!.concepto_id!, detalle: f!.detalle?.trim() || null, monto_mensual: monto, dia_pago: Number(f!.dia_pago) || 5, vigente_desde: f!.vigente_desde! }
    const o = f!.original
    let error
    if (o && Number(o.monto_mensual) === monto && o.vigente_desde === datos.vigente_desde && o.sucursal_id === datos.sucursal_id) {
      ;({ error } = await supabase.from('gastos_fijos').update({ concepto_id: datos.concepto_id, detalle: datos.detalle, dia_pago: datos.dia_pago }).eq('id', o.id))
    } else if (o) {
      // Cambio de monto: se cierra el anterior y empieza uno nuevo (queda el historial)
      if (datos.vigente_desde <= o.vigente_desde) return onMsg({ t: 'error', m: 'El nuevo monto debe empezar después del ' + fecha(o.vigente_desde) })
      ;({ error } = await supabase.from('gastos_fijos').update({ vigente_hasta: diaAntes(datos.vigente_desde) }).eq('id', o.id))
      if (!error) ({ error } = await supabase.from('gastos_fijos').insert(datos))
    } else {
      ;({ error } = await supabase.from('gastos_fijos').insert(datos))
    }
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setF(null); onMsg({ t: 'ok', m: 'Gasto fijo guardado.' }); cargar()
  }
  async function darDeBaja(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('gastos_fijos').update({ vigente_hasta: baja!.hasta }).eq('id', baja!.g.id)
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setBaja(null); onMsg({ t: 'ok', m: 'Gasto dado de baja.' }); cargar()
  }

  return (
    <>
      <div className="encabezado" style={{ marginBottom: 10 }}>
        <p className="ayuda" style={{ margin: 0, maxWidth: 680 }}>
          Lo que la empresa paga cada mes aunque no entre ningún vehículo: alquiler, sueldos, luz, agua, internet, impuestos, cuota del plan de pagos…
          Con esto se calcula el <strong>punto de equilibrio</strong>. Si el monto cambia, edítalo e indica desde cuándo: el monto anterior queda en el historial.
        </p>
        <div className="acciones" style={{ marginTop: 0 }}>
          <button className="sec" onClick={() => setVerAnt(!verAnt)}>{verAnt ? 'Ocultar anteriores' : 'Ver anteriores'}</button>
          <button onClick={() => setF({ sucursal_id: sucursales[0]?.id ?? null, vigente_desde: mesActual() + '-01', monto: '', dia_pago: 5 })}>+ Nuevo gasto fijo</button>
        </div>
      </div>
      <div className="grilla" style={{ marginBottom: 16 }}>
        {sucursales.map((s) => (
          <div key={s.id} className="indicador"><div className="etq">{s.nombre}: gasto fijo mensual</div>
            <div className="valor">{bs(totalVig(s.id) + generales / (sucursales.length || 1))}</div>
            <div className="ayuda">propios {bs(totalVig(s.id))} + generales {bs(generales / (sucursales.length || 1))}</div></div>
        ))}
        <div className="indicador"><div className="etq">Total de la empresa</div><div className="valor">{bs(lista.filter(vigente).reduce((a, g) => a + Number(g.monto_mensual), 0))}</div></div>
      </div>
      {grupos.map((gr) => {
        const filas = visibles.filter((g) => g.sucursal_id === gr.id)
        return (
          <div key={gr.id ?? 'gen'} className="tarjeta">
            <h2>{gr.nombre}</h2>
            {filas.length === 0 ? <p className="ayuda" style={{ margin: 0 }}>Sin gastos fijos.</p> : (
              <div className="tabla-env"><table>
                <thead><tr><th>Grupo · concepto</th><th>Detalle</th><th className="num">Monto mensual</th><th className="num">Se paga el día</th><th>Desde</th><th>Hasta</th><th></th></tr></thead>
                <tbody>
                  {filas.map((g) => (
                    <tr key={g.id} className={vigente(g) || futuro(g) ? '' : 'anulado'}>
                      <td>{etiqueta(g.concepto_id)}</td><td>{g.detalle ?? ''}</td><td className="num" style={{ fontWeight: 700 }}>{bs(g.monto_mensual)}</td><td className="num">{g.dia_pago}</td>
                      <td>{fecha(g.vigente_desde)}{futuro(g) && <> <span className="chip amarillo">desde ese día</span></>}</td><td>{g.vigente_hasta ? fecha(g.vigente_hasta) : '—'}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {!g.vigente_hasta && <>
                          <button className="sec chico" onClick={() => setF({ ...g, monto: String(g.monto_mensual), original: g })}>Editar</button>{' '}
                          <button className="sec chico" onClick={() => setBaja({ g, hasta: hoy })}>Dar de baja</button>
                        </>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </div>
        )
      })}

      {f && (
        <Modal titulo={f.original ? 'Editar gasto fijo' : 'Nuevo gasto fijo'} onCerrar={() => setF(null)}>
          <form onSubmit={guardar}>
            <div className="campos">
              <div className="campo"><label>Sucursal</label>
                <select value={f.sucursal_id ?? ''} disabled={!!f.original} onChange={(e) => setF({ ...f, sucursal_id: e.target.value || null })}>
                  {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                  <option value="">General (se reparte entre las sucursales)</option>
                </select>
              </div>
              <ElegirGasto valor={f.concepto_id ?? ''} cambiar={(id) => setF({ ...f, concepto_id: id })} />
              <div className="campo ancho"><label>Detalle</label><input value={f.detalle ?? ''} onChange={(e) => setF({ ...f, detalle: e.target.value })} placeholder="Ej: alquiler local Av. Mutualista" /></div>
              <div className="campo"><label>Monto mensual (Bs) *</label><input type="number" step="0.01" min="0.01" required value={f.monto ?? ''} onChange={(e) => setF({ ...f, monto: e.target.value })} /></div>
              <div className="campo"><label>Se paga el día *</label><input type="number" min="1" max="31" required value={f.dia_pago ?? 5} onChange={(e) => setF({ ...f, dia_pago: Number(e.target.value) })} /><div className="ayuda">Día del mes en que vence (para el flujo de caja).</div></div>
              <div className="campo"><label>{f.original ? 'Este monto rige desde' : 'Vigente desde'} *</label><input type="date" required value={f.vigente_desde ?? ''} onChange={(e) => setF({ ...f, vigente_desde: e.target.value })} />
                {f.original && <div className="ayuda">Si cambias el monto, pon la fecha desde la que rige el nuevo.</div>}</div>
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setF(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {baja && (
        <Modal titulo="Dar de baja gasto fijo" onCerrar={() => setBaja(null)}>
          <form onSubmit={darDeBaja}>
            <p>{etiqueta(baja.g.concepto_id)} · {bs(baja.g.monto_mensual)} {baja.g.sucursal_id ? `· ${nombreSucursal(baja.g.sucursal_id)}` : '· General'}</p>
            <div className="campo"><label>Último día vigente *</label><input type="date" required min={baja.g.vigente_desde} value={baja.hasta} onChange={(e) => setBaja({ ...baja, hasta: e.target.value })} /></div>
            <div className="acciones"><button>Dar de baja</button><button type="button" className="sec" onClick={() => setBaja(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}

function ManoObra({ onMsg }: { onMsg: (m: Msg) => void }) {
  const { sucursales, recargar } = useAuth()
  const [servs, setServs] = useState<Servicio[]>([])
  const [dias, setDias] = useState<Record<string, number>>({})
  const [desde, setDesde] = useState(mesActual() + '-01')
  const cargar = useCallback(async () => {
    const { data } = await supabase.from('servicios').select('*').eq('activo', true).order('orden').order('nombre')
    setServs((data as Servicio[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEffect(() => { setDias(Object.fromEntries(sucursales.map((s) => [s.id, s.dias_trabajo_mes]))) }, [sucursales])

  async function guardarMO(s: Servicio) {
    const { error } = await supabase.from('servicios').update({ costo_mo: Number(s.costo_mo) || 0 }).eq('id', s.id)
    onMsg(error ? { t: 'error', m: mensajeError(error) } : { t: 'ok', m: `Mano de obra de "${s.nombre}" guardada. Se aplica a las órdenes nuevas.` })
  }
  async function guardarDias(id: string) {
    const n = Number(dias[id])
    if (!(n >= 1 && n <= 31)) return onMsg({ t: 'error', m: 'Los días trabajados deben estar entre 1 y 31' })
    const { error } = await supabase.from('sucursales').update({ dias_trabajo_mes: n }).eq('id', id)
    if (!error) recargar()
    onMsg(error ? { t: 'error', m: mensajeError(error) } : { t: 'ok', m: 'Días trabajados guardados.' })
  }
  async function aplicar() {
    if (!confirm(`¿Aplicar la mano de obra actual a todas las órdenes recibidas desde el ${fecha(desde)}? Cambia la ganancia de esas órdenes.`)) return
    const { data, error } = await supabase.rpc('aplicar_mano_obra', { p_desde: desde })
    onMsg(error ? { t: 'error', m: mensajeError(error) } : { t: 'ok', m: `Listo: se actualizaron ${data ?? 0} servicio(s) de órdenes.` })
  }

  return (
    <>
      <div className="tarjeta">
        <h2>Mano de obra por servicio</h2>
        <p className="ayuda" style={{ marginTop: 0 }}>Cuánto cuesta en Bs la mano de obra de cada servicio (lo que se le paga o lo que cuesta el técnico por ese trabajo).
          Se resta del precio para calcular la ganancia. Cada orden guarda el valor del día en que se abrió.</p>
        <div className="tabla-env"><table>
          <thead><tr><th>Servicio</th><th className="num">Precio base</th><th className="num">Mano de obra (Bs)</th><th className="num">Queda (sin productos)</th><th></th></tr></thead>
          <tbody>
            {servs.map((s, i) => (
              <tr key={s.id}>
                <td>{s.nombre}</td><td className="num">{bs(s.precio_base)}</td>
                <td className="num"><input type="number" step="0.01" min="0" style={{ width: 110 }} value={s.costo_mo ?? 0}
                  onChange={(e) => setServs(servs.map((x, j) => j === i ? { ...x, costo_mo: Number(e.target.value) } : x))} /></td>
                <td className="num">{bs(Number(s.precio_base) - Number(s.costo_mo || 0))}</td>
                <td><button className="chico" onClick={() => guardarMO(s)}>Guardar</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <div className="acciones" style={{ alignItems: 'center' }}>
          <span className="ayuda">¿Órdenes anteriores sin mano de obra?</span>
          <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} style={{ width: 'auto' }} />
          <button className="sec" onClick={aplicar}>Aplicar a las órdenes desde esa fecha</button>
        </div>
      </div>
      <div className="tarjeta">
        <h2>Días trabajados al mes</h2>
        <p className="ayuda" style={{ marginTop: 0 }}>El gasto fijo del mes se divide entre estos días para saber cuánto hay que ganar cada día.</p>
        <div className="grilla">
          {sucursales.map((s) => (
            <div key={s.id} className="campo"><label>{s.nombre}</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" min="1" max="31" value={dias[s.id] ?? ''} onChange={(e) => setDias({ ...dias, [s.id]: Number(e.target.value) })} />
                <button className="chico" onClick={() => guardarDias(s.id)}>Guardar</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
