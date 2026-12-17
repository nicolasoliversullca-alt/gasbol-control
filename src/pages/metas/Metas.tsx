import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, hoyISO, mensajeError } from '../../lib/formato'
import { nombreMes } from '../../lib/excel'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'

export interface Avance { sucursal_id: string; sucursal: string; mes: string; meta_mant: number; meta_conv: number; meta_recal: number; meta_ventas: number; mant: number; conv: number; recal: number; ventas: number; dias_mes: number; dias_pasados: number }

/** Barra de avance de una meta, con la proyección a fin de mes */
export function BarraMeta({ titulo, real, meta, a, dinero = false }: { titulo: string; real: number; meta: number; a: Avance; dinero?: boolean }) {
  const f = (n: number) => dinero ? bs(n) : String(Math.round(n))
  const pct = meta > 0 ? Math.min(100, Math.round((real / meta) * 100)) : 0
  const proy = a.dias_pasados > 0 ? (real / a.dias_pasados) * a.dias_mes : 0
  const esperado = meta > 0 ? Math.round((a.dias_pasados / a.dias_mes) * 100) : 0
  const color = meta === 0 ? 'var(--suave)' : proy >= meta ? 'var(--verde)' : proy >= meta * 0.85 ? '#f0a500' : 'var(--rojo)'
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}><strong>{titulo}</strong>
        <span>{f(real)} {meta > 0 ? <>de {f(meta)} · <strong style={{ color }}>{pct}%</strong></> : <span className="ayuda">sin meta</span>}</span></div>
      <div style={{ position: 'relative', height: 12, background: '#eee', borderRadius: 6, overflow: 'hidden', margin: '4px 0' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: color }} />
        {meta > 0 && <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${esperado}%`, borderLeft: '2px dashed #333' }} title="Donde debería estar hoy" />}
      </div>
      {meta > 0 && a.dias_pasados > 0 && a.dias_pasados < a.dias_mes && <div className="ayuda">A este ritmo cierra el mes en {f(proy)}{proy < meta ? ` · faltarían ${f(meta - proy)}` : ' · cumple la meta'}</div>}
    </div>
  )
}

export default function Metas() {
  const { esSocio } = useAuth()
  const [mes, setMes] = useState(hoyISO().slice(0, 7))
  const [lista, setLista] = useState<Avance[] | null>(null)
  const [form, setForm] = useState<{ a: Avance; mant: string; conv: string; recal: string; ventas: string } | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const cargar = useCallback(async () => {
    setLista(null)
    const { data, error } = await supabase.rpc('avance_metas', { p_mes: mes + '-01' })
    if (error) setMsg({ t: 'error', m: mensajeError(error) })
    setLista((data as Avance[]) ?? [])
  }, [mes])
  useEffect(() => { cargar() }, [cargar])
  async function guardar(e: FormEvent) {
    e.preventDefault()
    const d = { sucursal_id: form!.a.sucursal_id, mes: mes + '-01', mantenimientos: Number(form!.mant) || 0, conversiones: Number(form!.conv) || 0, recalificaciones: Number(form!.recal) || 0, ventas_bs: Number(form!.ventas) || 0 }
    const { error } = await supabase.from('metas').upsert(d, { onConflict: 'sucursal_id,mes' })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setForm(null); setMsg({ t: 'ok', m: 'Metas guardadas.' }); cargar()
  }
  async function copiarMesAnterior() {
    const [a, m] = mes.split('-').map(Number); const ant = new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 10)
    const { data } = await supabase.from('metas').select('*').eq('mes', ant)
    if (!data?.length) return setMsg({ t: 'error', m: 'El mes anterior no tiene metas.' })
    const { error } = await supabase.from('metas').upsert(data.map((x) => ({ sucursal_id: x.sucursal_id, mes: mes + '-01', mantenimientos: x.mantenimientos, conversiones: x.conversiones, recalificaciones: x.recalificaciones, ventas_bs: x.ventas_bs })), { onConflict: 'sucursal_id,mes' })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setMsg({ t: 'ok', m: 'Se copiaron las metas del mes anterior.' }); cargar()
  }
  return (
    <>
      <div className="encabezado">
        <div><h1>Metas del mes</h1><p>Mantenimientos, conversiones, recalificaciones y ventas por sucursal · {nombreMes(mes)}</p></div>
        <div className="acciones" style={{ marginTop: 0, alignItems: 'center' }}>
          <input type="month" value={mes} onChange={(e) => setMes(e.target.value || hoyISO().slice(0, 7))} style={{ width: 'auto' }} aria-label="Mes" />
          {esSocio && <button className="sec" onClick={copiarMesAnterior}>Copiar metas del mes anterior</button>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {!lista ? <div className="cargando">Cargando…</div> : (
        <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(340px,1fr))' }}>
          {lista.map((a) => (
            <div key={a.sucursal_id} className="tarjeta" style={{ marginBottom: 0 }}>
              <div className="encabezado" style={{ marginBottom: 10 }}><h2 style={{ margin: 0 }}>{a.sucursal}</h2>
                {esSocio && <button className="sec chico" onClick={() => setForm({ a, mant: String(a.meta_mant), conv: String(a.meta_conv), recal: String(a.meta_recal), ventas: String(Number(a.meta_ventas)) })}>Definir metas</button>}</div>
              <BarraMeta titulo="Ventas" real={Number(a.ventas)} meta={Number(a.meta_ventas)} a={a} dinero />
              <BarraMeta titulo="Mantenimientos" real={a.mant} meta={a.meta_mant} a={a} />
              <BarraMeta titulo="Conversiones" real={a.conv} meta={a.meta_conv} a={a} />
              <BarraMeta titulo="Recalificaciones" real={a.recal} meta={a.meta_recal} a={a} />
              <p className="ayuda" style={{ margin: 0 }}>Día {a.dias_pasados} de {a.dias_mes}. La línea punteada marca dónde debería estar hoy.</p>
            </div>
          ))}
        </div>
      )}
      <p className="ayuda">Cuenta las órdenes terminadas del mes (las anuladas no cuentan). Ventas = precio de las órdenes y ventas de mostrador terminadas. Las metas las define un socio.</p>
      {form && (
        <Modal titulo={`Metas de ${form.a.sucursal} · ${nombreMes(mes)}`} onCerrar={() => setForm(null)}>
          <form onSubmit={guardar}>
            <div className="campos">
              <div className="campo"><label>Ventas (Bs)</label><input type="number" min="0" step="0.01" value={form.ventas} onChange={(e) => setForm({ ...form, ventas: e.target.value })} /></div>
              <div className="campo"><label>Mantenimientos</label><input type="number" min="0" value={form.mant} onChange={(e) => setForm({ ...form, mant: e.target.value })} /></div>
              <div className="campo"><label>Conversiones</label><input type="number" min="0" value={form.conv} onChange={(e) => setForm({ ...form, conv: e.target.value })} /></div>
              <div className="campo"><label>Recalificaciones</label><input type="number" min="0" value={form.recal} onChange={(e) => setForm({ ...form, recal: e.target.value })} /></div>
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setForm(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}
