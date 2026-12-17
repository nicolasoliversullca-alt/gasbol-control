import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { bs, fecha, hoyISO, mensajeError } from '../../lib/formato'
import Aviso from '../../components/Aviso'
import ModalMotivo from '../../components/ModalMotivo'
import PagarEgreso from '../../components/PagarEgreso'
import { GastosFijos } from '../costos/Costos'
import type { GastoFijoMes } from '../../types'

interface PagoE { id: string; fecha: string; monto: number; origen: string; referencia: string | null; mes: string | null; anulado: boolean; motivo_anulacion: string | null; gasto_fijo_id: string | null; cuentas: { nombre: string } | null }
const CHIP: Record<string, [string, string]> = { pagado: ['Pagado', 'verde'], pendiente: ['Pendiente', 'amarillo'], vencido: ['Vencido', 'rojo'] }

export default function GastosFijosPagos() {
  const [p, setP] = useState<'mes' | 'lista'>('mes')
  const [mes, setMes] = useState(hoyISO().slice(0, 7))
  const [filas, setFilas] = useState<GastoFijoMes[] | null>(null)
  const [pagos, setPagos] = useState<PagoE[]>([])
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [pagar, setPagar] = useState<GastoFijoMes | null>(null)
  const [anular, setAnular] = useState<PagoE | null>(null)
  const ok = (m: string) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }

  const cargar = useCallback(async () => {
    setFilas(null)
    const [a, b] = await Promise.all([
      supabase.rpc('gastos_fijos_mes', { p_mes: mes + '-01' }),
      supabase.from('pagos_egresos').select('*, cuentas(nombre)').eq('tipo', 'gasto_fijo').eq('mes', mes + '-01').order('creado', { ascending: false }),
    ])
    if (a.error) setMsg({ t: 'error', m: mensajeError(a.error) })
    setFilas((a.data as GastoFijoMes[]) ?? []); setPagos((b.data as unknown as PagoE[]) ?? [])
  }, [mes])
  useEffect(() => { if (p === 'mes') cargar() }, [cargar, p])

  async function confirmarAnular(motivo: string) {
    const { error } = await supabase.from('pagos_egresos').update({ anulado: true, motivo_anulacion: motivo }).eq('id', anular!.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setAnular(null); ok('Pago anulado.'); cargar()
  }
  const t = (filas ?? []).reduce((a, x) => ({ m: a.m + Number(x.monto), p: a.p + Number(x.pagado), v: a.v + (x.estado === 'vencido' ? Number(x.saldo) : 0) }), { m: 0, p: 0, v: 0 })

  return (
    <>
      <div className="encabezado"><div><h1>Gastos fijos</h1><p>Solo socios · lo que se paga cada mes y si ya está pagado</p></div></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="pestanas">
        <button className={p === 'mes' ? 'activa' : ''} onClick={() => setP('mes')}>Pagos del mes</button>
        <button className={p === 'lista' ? 'activa' : ''} onClick={() => setP('lista')}>Lista de gastos fijos</button>
      </div>
      {p === 'lista' && <GastosFijos onMsg={(m) => { setMsg(m); window.scrollTo(0, 0) }} />}
      {p === 'mes' && <>
        <div className="acciones" style={{ marginTop: 0, marginBottom: 12, alignItems: 'center' }}>
          <label style={{ fontWeight: 700, margin: 0 }}>Mes</label>
          <input type="month" value={mes} onChange={(e) => setMes(e.target.value || hoyISO().slice(0, 7))} style={{ width: 'auto' }} />
        </div>
        <div className="grilla" style={{ marginBottom: 16 }}>
          <div className="indicador"><div className="etq">Gastos fijos del mes</div><div className="valor">{bs(t.m)}</div></div>
          <div className="indicador"><div className="etq">Pagado</div><div className="valor" style={{ color: 'var(--verde)' }}>{bs(t.p)}</div></div>
          <div className="indicador"><div className="etq">Falta pagar</div><div className="valor">{bs(t.m - t.p)}</div></div>
          <div className="indicador"><div className="etq">Vencido sin pagar</div><div className="valor" style={{ color: t.v ? 'var(--rojo)' : undefined }}>{bs(t.v)}</div></div>
        </div>
        <div className="tarjeta">
          {!filas ? <div className="cargando">Cargando…</div> : filas.length === 0 ? <p className="ayuda">No hay gastos fijos para este mes. Cárgalos en "Lista de gastos fijos".</p> : (
            <div className="tabla-env"><table>
              <thead><tr><th>Vence</th><th>Gasto</th><th>Sucursal</th><th className="num">Monto</th><th className="num">Pagado</th><th>Estado</th><th></th></tr></thead>
              <tbody>{filas.map((g) => (
                <tr key={g.id}>
                  <td>{fecha(g.vence)}</td><td>{g.concepto}{g.detalle && <div className="ayuda">{g.detalle}</div>}</td><td>{g.sucursal}</td>
                  <td className="num">{bs(g.monto)}</td><td className="num">{bs(g.pagado)}</td>
                  <td><span className={'chip ' + CHIP[g.estado][1]}>{CHIP[g.estado][0]}</span></td>
                  <td style={{ textAlign: 'right' }}>{Number(g.saldo) > 0 && <button className="chico" onClick={() => setPagar(g)}>Registrar pago</button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          <p className="ayuda">Si el gasto se pagó con el efectivo o el QR de una sucursal y ya está en la caja, al registrar el pago elige "Ya se registró en la caja": solo se marca como pagado, sin descontar dos veces.</p>
        </div>
        {pagos.length > 0 && (
          <div className="tarjeta"><h2>Pagos registrados en el mes</h2>
            <div className="tabla-env"><table>
              <thead><tr><th>Fecha</th><th>Gasto</th><th>De dónde</th><th>Referencia</th><th className="num">Monto</th><th></th></tr></thead>
              <tbody>{pagos.map((x) => (
                <tr key={x.id} className={x.anulado ? 'anulado' : ''}>
                  <td>{fecha(x.fecha)}</td><td>{(filas ?? []).find((g) => g.id === x.gasto_fijo_id)?.concepto ?? ''}</td>
                  <td>{x.origen === 'caja' ? 'Caja de la sucursal' : x.cuentas?.nombre}</td><td>{x.referencia ?? '—'}{x.anulado && <div className="ayuda">Anulado: {x.motivo_anulacion}</div>}</td>
                  <td className="num">{bs(x.monto)}</td><td>{!x.anulado && <button className="sec chico" onClick={() => setAnular(x)}>Anular</button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </div>
        )}
      </>}
      {pagar && <PagarEgreso titulo={`Pagar ${pagar.concepto} · ${mes.slice(5)}/${mes.slice(0, 4)}`} saldo={Number(pagar.saldo)}
        datos={{ tipo: 'gasto_fijo', gasto_fijo_id: pagar.id, mes: mes + '-01' }} onCerrar={() => setPagar(null)} onListo={(m) => { setPagar(null); ok(m); cargar() }} />}
      {anular && <ModalMotivo titulo="Anular pago" onConfirmar={confirmarAnular} onCerrar={() => setAnular(null)} />}
    </>
  )
}
