import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { enlaceWhatsapp, fecha, fechaHora, hoyISO, mensajeError } from '../../lib/formato'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import ModalMotivo from '../../components/ModalMotivo'
import { RESULTADOS_AVISO, type PorAvisar as Fila, type ResultadoAviso } from '../../types'

const TIPO: Record<string, string> = { mantenimiento: 'Mantenimiento', recalificacion: 'Recalificación' }
const RES: Record<string, string> = { avisado: 'Avisado', agendo: 'Agendó', no_responde: 'No responde', ya_no_tiene: 'Ya no tiene el vehículo', otro: 'Otro' }
const sumarDias = (n: number) => { const d = new Date(hoyISO() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

function ChipDias({ dias }: { dias: number }) {
  if (dias < 0) return <span className="chip rojo">vencido hace {-dias} día{dias === -1 ? '' : 's'}</span>
  if (dias === 0) return <span className="chip rojo">vence hoy</span>
  return <span className="chip amarillo">en {dias} día{dias === 1 ? '' : 's'}</span>
}

interface Resumen { avisos: number; vehiculos: number; agendaron: number; no_responden: number; ya_no_tienen: number; volvieron: number }
interface AvisoHist { id: string; tipo: string; fecha_vence: string; resultado: string; nota: string | null; volver_el: string | null; creado: string; anulado: boolean; motivo_anulacion: string | null; usuario: string | null
  vehiculos: { id: string; placa: string; clientes: { nombre: string } | null } | null }

export default function PorAvisar() {
  const { perfil, esSocio, puede, sucursales, nombreSucursal } = useAuth()
  const editar = puede('seguimiento', 'editar')
  const [pestana, setPestana] = useState<'lista' | 'historial'>('lista')
  const [suc, setSuc] = useState('')
  const [tipo, setTipo] = useState('')
  const [buscar, setBuscar] = useState('')
  const [filas, setFilas] = useState<Fila[] | null>(null)
  const [plantilla, setPlantilla] = useState('')
  const [res, setRes] = useState<Resumen | null>(null)
  const [hist, setHist] = useState<AvisoHist[]>([])
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [modal, setModal] = useState<{ f: Fila; resultado: ResultadoAviso; nota: string; volver: string } | null>(null)
  const [anular, setAnular] = useState<AvisoHist | null>(null)
  const sucursal = esSocio ? suc : perfil?.sucursal_id ?? ''

  const cargar = useCallback(async () => {
    setFilas(null)
    const inicioMes = hoyISO().slice(0, 8) + '01'
    const [a, b, c] = await Promise.all([
      supabase.rpc('por_avisar', { p_sucursal: sucursal || null }),
      supabase.from('configuracion').select('plantilla_whatsapp').eq('id', 1).maybeSingle(),
      supabase.rpc('resumen_avisos', { p_sucursal: sucursal || null, p_desde: inicioMes, p_hasta: hoyISO() }),
    ])
    if (a.error) setMsg({ t: 'error', m: mensajeError(a.error) })
    setFilas((a.data as Fila[]) ?? [])
    setPlantilla(b.data?.plantilla_whatsapp ?? '')
    setRes((c.data as Resumen) ?? null)
  }, [sucursal])
  const cargarHist = useCallback(async () => {
    let q = supabase.from('avisos_clientes').select('*, vehiculos(id, placa, clientes(nombre))').order('creado', { ascending: false }).limit(300)
    if (sucursal) q = q.eq('sucursal_id', sucursal)
    const { data } = await q
    setHist((data as unknown as AvisoHist[]) ?? [])
    const ids = [...new Set(((data ?? []) as AvisoHist[]).map((x) => x.usuario).filter(Boolean))] as string[]
    if (ids.length) {
      const { data: us } = await supabase.from('profiles').select('id, nombre').in('id', ids)
      setNombres(Object.fromEntries((us ?? []).map((u) => [u.id, u.nombre])))
    }
  }, [sucursal])
  useEffect(() => { cargar() }, [cargar])
  useEffect(() => { if (pestana === 'historial') cargarHist() }, [pestana, cargarHist])

  const mensaje = (f: Fila) => (plantilla || 'Hola {nombre}, le recordamos que su vehículo {placa} tiene su {servicio} el {fecha}.')
    .replaceAll('{nombre}', f.cliente.split(' ')[0] || f.cliente).replaceAll('{placa}', f.placa)
    .replaceAll('{servicio}', TIPO[f.tipo].toLowerCase()).replaceAll('{fecha}', fecha(f.fecha_vence))
    .replaceAll('{sucursal}', f.sucursal ?? '')
  const abrirResultado = (f: Fila, resultado: ResultadoAviso = 'avisado') =>
    setModal({ f, resultado, nota: '', volver: sumarDias(RESULTADOS_AVISO.find((r) => r.v === resultado)?.dias ?? 3) })

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const m = modal!
    const conVolver = RESULTADOS_AVISO.find((r) => r.v === m.resultado)?.dias != null
    const { error } = await supabase.from('avisos_clientes').insert({
      vehiculo_id: m.f.vehiculo_id, tipo: m.f.tipo, fecha_vence: m.f.fecha_vence, resultado: m.resultado,
      nota: m.nota.trim() || null, volver_el: conVolver ? m.volver || null : null, sucursal_id: m.f.sucursal_id ?? perfil?.sucursal_id ?? null,
    })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setModal(null); setMsg({ t: 'ok', m: `Resultado anotado para ${m.f.placa}.` }); cargar()
  }
  async function confirmarAnular(motivo: string) {
    const { error } = await supabase.from('avisos_clientes').update({ anulado: true, motivo_anulacion: motivo }).eq('id', anular!.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setAnular(null); setMsg({ t: 'ok', m: 'Aviso anulado.' }); cargarHist(); cargar()
  }

  const vistas = (filas ?? []).filter((f) => (!tipo || f.tipo === tipo) && (!buscar || (f.placa + ' ' + f.cliente).toLowerCase().includes(buscar.toLowerCase())))
  const vencidos = vistas.filter((f) => f.dias < 0).length

  return (
    <>
      <div className="encabezado">
        <div><h1>Por avisar</h1><p>Mantenimientos y recalificaciones por vencer y vencidos · {esSocio ? (suc ? nombreSucursal(suc) : 'las dos sucursales') : `Sucursal ${nombreSucursal(perfil?.sucursal_id ?? null)}`}</p></div>
        {esSocio && (
          <select value={suc} onChange={(e) => setSuc(e.target.value)} style={{ width: 'auto', fontWeight: 700 }} aria-label="Sucursal">
            <option value="">Las dos sucursales</option>
            {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        )}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      {res && (
        <div className="grilla" style={{ marginBottom: 16 }}>
          <div className="indicador"><div className="etq">Por avisar hoy</div><div className="valor" style={{ color: filas?.length ? 'var(--rojo)' : undefined }}>{filas?.length ?? '…'}</div></div>
          <div className="indicador"><div className="etq">Vehículos avisados este mes</div><div className="valor">{res.vehiculos}</div></div>
          <div className="indicador"><div className="etq">Agendaron este mes</div><div className="valor">{res.agendaron}</div></div>
          <div className="indicador"><div className="etq">Volvieron al taller (45 días)</div>
            <div className="valor" style={{ color: 'var(--verde)' }}>{res.volvieron}{res.vehiculos > 0 && <span style={{ fontSize: '1rem' }}> · {Math.round((res.volvieron / res.vehiculos) * 100)}%</span>}</div></div>
        </div>
      )}

      <div className="pestanas">
        <button className={pestana === 'lista' ? 'activa' : ''} onClick={() => setPestana('lista')}>Lista de hoy</button>
        <button className={pestana === 'historial' ? 'activa' : ''} onClick={() => setPestana('historial')}>Avisos registrados</button>
      </div>

      {pestana === 'lista' && (
        <div className="tarjeta">
          <div className="acciones" style={{ marginTop: 0, marginBottom: 10 }}>
            <input placeholder="Buscar placa o cliente" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ maxWidth: 240 }} />
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={{ width: 'auto' }}>
              <option value="">Mantenimientos y recalificaciones</option><option value="mantenimiento">Solo mantenimientos</option><option value="recalificacion">Solo recalificaciones</option>
            </select>
            {vencidos > 0 && <span className="chip rojo" style={{ alignSelf: 'center' }}>{vencidos} vencido(s)</span>}
          </div>
          {!filas ? <div className="cargando">Cargando…</div> : vistas.length === 0 ? <p className="ayuda">No hay clientes por avisar. 👍</p> : (
            <div className="tabla-env"><table>
              <thead><tr><th>Vence</th><th>Cliente</th><th>Placa</th><th>Qué toca</th>{esSocio && !suc && <th>Sucursal</th>}<th>Último aviso</th><th></th></tr></thead>
              <tbody>
                {vistas.map((f) => (
                  <tr key={f.vehiculo_id + f.tipo}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fecha(f.fecha_vence)}<br /><ChipDias dias={f.dias} /></td>
                    <td>{f.cliente}<div className="ayuda">{f.whatsapp}</div></td>
                    <td><Link to={`/vehiculos/${f.vehiculo_id}`}><strong>{f.placa}</strong></Link></td>
                    <td>{TIPO[f.tipo]}{f.cilindros && <div className="ayuda">{f.cilindros}</div>}</td>
                    {esSocio && !suc && <td>{f.sucursal ?? '—'}</td>}
                    <td>{f.ultimo_resultado ? <><span className="chip">{RES[f.ultimo_resultado]}</span> <span className="ayuda">{fechaHora(f.ultimo_aviso)} · {f.avisos} aviso(s)</span>{f.ultima_nota && <div className="ayuda">{f.ultima_nota}</div>}</> : <span className="ayuda">Sin avisar</span>}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      {editar && <>
                        <a className="boton chico" href={enlaceWhatsapp(f.whatsapp, mensaje(f))} target="_blank" rel="noreferrer" onClick={() => abrirResultado(f)}>WhatsApp</a>{' '}
                        <button className="sec chico" onClick={() => abrirResultado(f, 'agendo')}>Anotar resultado</button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          <p className="ayuda">El botón WhatsApp abre el mensaje ya escrito (la plantilla se cambia en Configuración › Parámetros). Después anota qué pasó:
            si agendó o ya no tiene el vehículo sale de la lista; si no responde, vuelve a aparecer en la fecha que elijas. Los vehículos que están en el taller no aparecen.</p>
        </div>
      )}

      {pestana === 'historial' && (
        <div className="tarjeta">
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Placa / cliente</th><th>Qué toca</th><th>Resultado</th><th>Volver a avisar</th><th>Registró</th><th></th></tr></thead>
            <tbody>
              {hist.length === 0 && <tr><td colSpan={7} className="ayuda">Todavía no hay avisos registrados.</td></tr>}
              {hist.map((h) => (
                <tr key={h.id} className={h.anulado ? 'anulado' : ''}>
                  <td>{fechaHora(h.creado)}</td>
                  <td>{h.vehiculos && <Link to={`/vehiculos/${h.vehiculos.id}`}><strong>{h.vehiculos.placa}</strong></Link>} {h.vehiculos?.clientes?.nombre}</td>
                  <td>{TIPO[h.tipo]}<div className="ayuda">vence {fecha(h.fecha_vence)}</div></td>
                  <td><span className={'chip ' + (h.resultado === 'agendo' ? 'verde' : h.resultado === 'no_responde' ? 'amarillo' : '')}>{RES[h.resultado]}</span>{h.nota && <div className="ayuda">{h.nota}</div>}
                    {h.anulado && <div className="ayuda">Anulado: {h.motivo_anulacion}</div>}</td>
                  <td>{h.volver_el ? fecha(h.volver_el) : '—'}</td>
                  <td>{h.usuario ? nombres[h.usuario] ?? '' : ''}</td>
                  <td>{esSocio && !h.anulado && <button className="sec chico" onClick={() => setAnular(h)}>Anular</button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {modal && (
        <Modal titulo={`Resultado del aviso · ${modal.f.placa}`} onCerrar={() => setModal(null)}>
          <form onSubmit={guardar}>
            <p style={{ marginTop: 0 }}>{modal.f.cliente} · {TIPO[modal.f.tipo]} que vence el {fecha(modal.f.fecha_vence)}</p>
            <div className="campo"><label>¿Qué pasó? *</label>
              {RESULTADOS_AVISO.map((r) => (
                <label key={r.v} style={{ display: 'block', fontWeight: 400, margin: '4px 0' }}>
                  <input type="radio" name="res" style={{ width: 'auto', marginRight: 6 }} checked={modal.resultado === r.v}
                    onChange={() => setModal({ ...modal, resultado: r.v, volver: sumarDias(r.dias ?? 3) })} />{r.t}
                </label>
              ))}
            </div>
            <div className="campos">
              {RESULTADOS_AVISO.find((r) => r.v === modal.resultado)?.dias != null &&
                <div className="campo"><label>Volver a avisar el</label><input type="date" min={sumarDias(1)} value={modal.volver} onChange={(e) => setModal({ ...modal, volver: e.target.value })} /></div>}
              <div className="campo ancho"><label>Nota</label><input value={modal.nota} onChange={(e) => setModal({ ...modal, nota: e.target.value })} placeholder="Ej: viene el sábado en la mañana" /></div>
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setModal(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {anular && <ModalMotivo titulo="Anular aviso" onConfirmar={confirmarAnular} onCerrar={() => setAnular(null)} />}
    </>
  )
}
