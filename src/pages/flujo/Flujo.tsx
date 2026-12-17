import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { bs, fecha, mensajeError } from '../../lib/formato'
import Aviso from '../../components/Aviso'
import type { Flujo as TFlujo } from '../../types'

const TIPO: Record<string, string> = { programa: 'Cobro del programa', gasto_fijo: 'Gasto fijo', compra: 'Compra' }
const corto = (f: string) => fecha(f).slice(0, 5)

export default function Flujo() {
  const [d, setD] = useState<TFlujo | null>(null)
  const [error, setError] = useState('')
  const [conClientes, setConClientes] = useState(true)
  const [abierta, setAbierta] = useState<number | null>(1)
  useEffect(() => {
    supabase.rpc('flujo_caja', { p_semanas: 4 }).then(({ data, error }) => { if (error) setError(mensajeError(error)); setD(data as TFlujo) })
  }, [])
  if (error) return <Aviso tipo="error">{error}</Aviso>
  if (!d) return <div className="cargando">Calculando…</div>

  let saldo = Number(d.saldo_inicial)
  const filas = d.semanas.map((s) => {
    const ini = saldo
    const cli = conClientes ? Number(d.clientes_semana) : 0
    const entra = Number(s.programa) + cli, sale = Number(s.gastos_fijos) + Number(s.compras)
    saldo = ini + entra - sale
    return { ...s, ini, cli, entra, sale, fin: saldo, corta: saldo < Number(d.fondo_minimo) }
  })
  const minimo = Math.min(...filas.map((f) => f.fin))
  const escala = Math.max(...filas.map((f) => Math.abs(f.fin)), Number(d.fondo_minimo), 1)
  const cortas = filas.filter((f) => f.corta)

  return (
    <>
      <div className="encabezado"><div><h1>Flujo de caja · próximas 4 semanas</h1><p>Solo socios · para anticipar las semanas cortas de dinero</p></div></div>
      {cortas.length > 0
        ? <Aviso tipo="error">Semana corta de dinero: en la semana {cortas[0].n} ({corto(cortas[0].desde)} al {corto(cortas[0].hasta)}) el saldo baja a {bs(cortas[0].fin)}, por debajo del fondo mínimo de {bs(d.fondo_minimo)}.</Aviso>
        : <Aviso tipo="ok">Las próximas 4 semanas se mantienen sobre el fondo mínimo de {bs(d.fondo_minimo)}.</Aviso>}

      <div className="grilla" style={{ marginBottom: 16 }}>
        <div className="indicador"><div className="etq">Saldo de hoy</div><div className="valor">{bs(d.saldo_inicial)}</div><div className="ayuda">bancos {bs(d.bancos)} + efectivo de las cajas {bs(d.efectivo)}</div></div>
        <div className="indicador"><div className="etq">Saldo más bajo de las 4 semanas</div><div className="valor" style={{ color: minimo < Number(d.fondo_minimo) ? 'var(--rojo)' : 'var(--verde)' }}>{bs(minimo)}</div></div>
        <div className="indicador"><div className="etq">Por cobrar al programa (en 4 semanas)</div><div className="valor">{bs(filas.reduce((a, f) => a + Number(f.programa), 0))}</div><div className="ayuda">se calcula que paga {d.dias_pago_programa} días después del envío</div></div>
        <div className="indicador"><div className="etq">Gastos fijos y compras por pagar</div><div className="valor">{bs(filas.reduce((a, f) => a + f.sale, 0))}</div></div>
      </div>

      <div className="tarjeta">
        <div className="encabezado" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Saldo al final de cada semana</h2>
          <label style={{ fontWeight: 400, margin: 0 }}><input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={conClientes} onChange={(e) => setConClientes(e.target.checked)} />
            Incluir cobros a clientes estimados ({bs(d.clientes_semana)} por semana, promedio de las últimas 4)</label>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {filas.map((f) => (
            <div key={f.n} style={{ display: 'grid', gridTemplateColumns: '120px minmax(0,1fr) 130px', gap: 10, alignItems: 'center' }}>
              <div className="ayuda" style={{ whiteSpace: 'nowrap' }}>Semana {f.n}<br />{corto(f.desde)} – {corto(f.hasta)}</div>
              <div style={{ position: 'relative', height: 26, background: '#f2f2f2', borderRadius: 6, overflow: 'hidden' }}>
                <div style={{ width: `${Math.max(2, Math.abs(f.fin) / escala * 100)}%`, height: '100%', background: f.fin < 0 ? 'var(--rojo)' : f.corta ? '#f0a500' : 'var(--verde)' }} />
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${Number(d.fondo_minimo) / escala * 100}%`, borderLeft: '2px dashed #333' }} title="Fondo mínimo" />
              </div>
              <div className="num" style={{ fontWeight: 700, color: f.corta ? 'var(--rojo)' : undefined, textAlign: 'right' }}>{bs(f.fin)}</div>
            </div>
          ))}
        </div>
        <p className="ayuda">La línea punteada es el fondo mínimo ({bs(d.fondo_minimo)}, se cambia en Configuración › Parámetros). Naranja: debajo del mínimo; rojo: saldo negativo.</p>
      </div>

      <div className="tarjeta">
        <h2>Semana por semana</h2>
        <div className="tabla-env"><table>
          <thead><tr><th>Semana</th><th className="num">Saldo inicial</th><th className="num">+ Programa</th>{conClientes && <th className="num">+ Clientes (estimado)</th>}<th className="num">− Gastos fijos</th><th className="num">− Compras</th><th className="num">Saldo final</th><th></th></tr></thead>
          <tbody>{filas.map((f) => (
            <tr key={f.n} className="clic" onClick={() => setAbierta(abierta === f.n ? null : f.n)} style={{ background: f.corta ? '#fdecee' : undefined }}>
              <td>{f.n} · {corto(f.desde)} – {corto(f.hasta)}</td><td className="num">{bs(f.ini)}</td><td className="num">{bs(f.programa)}</td>{conClientes && <td className="num">{bs(f.cli)}</td>}
              <td className="num">{bs(f.gastos_fijos)}</td><td className="num">{bs(f.compras)}</td><td className="num" style={{ fontWeight: 700, color: f.corta ? 'var(--rojo)' : undefined }}>{bs(f.fin)}</td>
              <td className="ayuda">{abierta === f.n ? 'ocultar' : 'ver detalle'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </div>

      {abierta && (() => {
        const f = filas.find((x) => x.n === abierta)!
        const det = d.detalle.filter((x) => x.fecha >= f.desde && x.fecha <= f.hasta)
        return (
          <div className="tarjeta"><h2>Detalle de la semana {f.n}</h2>
            {det.length === 0 ? <p className="ayuda">Sin cobros del programa, gastos fijos ni compras esta semana.</p> : (
              <div className="tabla-env"><table>
                <thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th className="num">Entra</th><th className="num">Sale</th></tr></thead>
                <tbody>{det.map((x, i) => (
                  <tr key={i}><td>{fecha(x.fecha)}{x.atrasado && <> <span className="chip rojo">atrasado</span></>}</td><td>{TIPO[x.tipo]}</td>
                    <td>{x.concepto}{x.observado && <> <span className="chip amarillo">observado</span></>}</td>
                    <td className="num">{x.tipo === 'programa' ? bs(x.monto) : ''}</td><td className="num">{x.tipo !== 'programa' ? bs(x.monto) : ''}</td></tr>
                ))}</tbody>
              </table></div>
            )}
            <p className="ayuda">Lo atrasado (el programa que ya debía haber pagado, gastos o compras vencidos sin pagar) se cuenta en la semana 1. Para mejorar el flujo: <Link to="/programa">cobrar al programa</Link>, mover la fecha de pago de una <Link to="/compras">compra</Link> o pasar dinero de la cuenta de ahorro.</p>
          </div>
        )
      })()}
    </>
  )
}
