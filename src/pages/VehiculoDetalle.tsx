import { abreOrdenes } from '../lib/permisos'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { enlaceWhatsapp, fecha, fechaHora, mensajeError } from '../lib/formato'
import type { Cilindro, Cliente, Configuracion, Vehiculo } from '../types'
import FormCilindros, { CamposCilindro, cilindroParaGuardar, cilindroTieneDatos, cilindroVacio, type DatosCilindro } from '../components/FormCilindros'
import Aviso from '../components/Aviso'
import Modal from '../components/Modal'
import ChipVence from '../components/ChipVence'
import ChipEstado from '../components/ChipEstado'
import type { EstadoOrden } from '../types'
import FormCliente, { clienteParaGuardar, type DatosCliente } from '../components/FormCliente'
import { useCatalogos } from '../hooks/useCatalogos'
import FormVehiculo, { vehiculoParaGuardar, vehiculoVacio, type DatosVehiculo } from '../components/FormVehiculo'

const aTexto = (s: string | null) => s ?? ''
const vehiculoAForm = (v: Vehiculo): DatosVehiculo => ({
  placa: v.placa, tipo_kit: aTexto(v.tipo_kit),
  fecha_conversion: aTexto(v.fecha_conversion), ult_mantenimiento: aTexto(v.ult_mantenimiento),
  sucursal_id: aTexto(v.sucursal_id), observaciones: aTexto(v.observaciones),
})
const clienteAForm = (c: Cliente): DatosCliente => ({
  nombre: c.nombre, whatsapp: c.whatsapp, origen: aTexto(c.origen), tipo: aTexto(c.tipo), observaciones: aTexto(c.observaciones),
})

export default function VehiculoDetalle() {
  const { id } = useParams()
  const nav = useNavigate()
  const { esSocio, sucursales, nombreSucursal, perfil, puede } = useAuth()
  const editar = puede('vehiculos', 'editar')
  const [veh, setVeh] = useState<Vehiculo | null>(null)
  const [otros, setOtros] = useState<Vehiculo[]>([])
  const [cfg, setCfg] = useState<Configuracion | null>(null)
  const [noExiste, setNoExiste] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [editV, setEditV] = useState<DatosVehiculo | null>(null)
  const [editC, setEditC] = useState<DatosCliente | null>(null)
  const [otroVeh, setOtroVeh] = useState<DatosVehiculo | null>(null)
  const [otroCils, setOtroCils] = useState<DatosCilindro[]>([cilindroVacio()])
  const [anular, setAnular] = useState<null | 'vehiculo' | 'cliente'>(null)
  const [motivo, setMotivo] = useState('')
  const { listas } = useCatalogos()
  const [historial, setHistorial] = useState<{ id: string; numero: number; fecha: string; sucursal: string; servicio: string; estado: EstadoOrden; tecnico: string | null; anulado: boolean; propia: boolean }[]>([])
  const [editCil, setEditCil] = useState<{ id: string | null; datos: DatosCilindro } | null>(null)
  const [retirarCil, setRetirarCil] = useState<Cilindro | null>(null)
  const [motivoCil, setMotivoCil] = useState('')
  const [avisos, setAvisos] = useState<{ id: string; tipo: string; resultado: string; nota: string | null; creado: string }[]>([])

  const cargar = useCallback(async () => {
    const { data } = await supabase.from('vehiculos').select('*, clientes(*), cilindros(*)').eq('id', id!).maybeSingle()
    if (!data) { setNoExiste(true); return }
    const v = data as Vehiculo
    setVeh(v)
    const { data: o } = await supabase.from('vehiculos').select('*').eq('cliente_id', v.cliente_id).neq('id', v.id).order('placa')
    setOtros((o as Vehiculo[]) ?? [])
    const { data: h } = await supabase.rpc('historial_vehiculo', { p_vehiculo: v.id })
    setHistorial(h ?? [])
    const { data: c } = await supabase.from('configuracion').select('*').eq('id', 1).maybeSingle()
    setCfg(c as Configuracion)
    const { data: av } = await supabase.from('avisos_clientes').select('id, tipo, resultado, nota, creado').eq('vehiculo_id', v.id).eq('anulado', false).order('creado', { ascending: false }).limit(10)
    setAvisos(av ?? [])
  }, [id])

  useEffect(() => { cargar() }, [cargar])

  if (noExiste) return <div className="tarjeta"><h2>Vehículo no encontrado</h2><Link to="/vehiculos">Volver</Link></div>
  if (!veh) return <div className="cargando">Cargando…</div>
  const cli = veh.clientes!
  const cilindros = [...(veh.cilindros ?? [])].sort((a, b) => Number(b.activo) - Number(a.activo) || a.posicion - b.posicion)
  const activos = cilindros.filter((c) => c.activo)

  function mensajeWa(tipo: string, f: string | null) {
    const plantilla = cfg?.plantilla_whatsapp ?? 'Hola {nombre}, le recordamos su {servicio} del vehículo {placa} el {fecha}.'
    return plantilla
      .replaceAll('{nombre}', cli.nombre.split(' ')[0])
      .replaceAll('{placa}', veh!.placa)
      .replaceAll('{servicio}', tipo)
      .replaceAll('{fecha}', fecha(f))
  }

  async function guardarVehiculo(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('vehiculos').update(vehiculoParaGuardar(editV!)).eq('id', veh!.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setEditV(null); setMsg({ t: 'ok', m: 'Vehículo actualizado.' }); cargar()
  }

  async function guardarCilindro(e: FormEvent) {
    e.preventDefault()
    const datos = cilindroParaGuardar(editCil!.datos)
    const { error } = editCil!.id
      ? await supabase.from('cilindros').update(datos).eq('id', editCil!.id)
      : await supabase.from('cilindros').insert({ ...datos, vehiculo_id: veh!.id })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setEditCil(null); setMsg({ t: 'ok', m: 'Cilindro guardado. La próxima recalificación se recalculó.' }); cargar()
  }

  async function confirmarRetiro(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('cilindros').update({ activo: false, motivo_baja: motivoCil }).eq('id', retirarCil!.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setRetirarCil(null); setMsg({ t: 'ok', m: 'Cilindro retirado. Queda en el historial.' }); cargar()
  }

  async function guardarCliente(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('clientes').update(clienteParaGuardar(editC!)).eq('id', cli.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setEditC(null); setMsg({ t: 'ok', m: 'Cliente actualizado.' }); cargar()
  }

  async function agregarOtro(e: FormEvent) {
    e.preventDefault()
    const { data, error } = await supabase.from('vehiculos').insert({ ...vehiculoParaGuardar(otroVeh!), cliente_id: cli.id }).select('id').single()
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    const conDatos = otroCils.filter(cilindroTieneDatos)
    if (conDatos.length) {
      const { error: e2 } = await supabase.from('cilindros').insert(conDatos.map((c, i) => ({ ...cilindroParaGuardar(c), vehiculo_id: data.id, posicion: i + 1 })))
      if (e2) return setMsg({ t: 'error', m: mensajeError(e2) })
    }
    setOtroVeh(null); setOtroCils([cilindroVacio()]); nav(`/vehiculos/${data.id}`)
  }

  async function confirmarAnulacion(e: FormEvent) {
    e.preventDefault()
    const tabla = anular === 'vehiculo' ? 'vehiculos' : 'clientes'
    const idReg = anular === 'vehiculo' ? veh!.id : cli.id
    const { error } = await supabase.from(tabla).update({ anulado: true, motivo_anulacion: motivo }).eq('id', idReg)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setAnular(null); setMotivo(''); setMsg({ t: 'ok', m: 'Registro anulado. Queda en la auditoría.' }); cargar()
  }

  async function reactivar(tabla: 'vehiculos' | 'clientes', idReg: string) {
    const { error } = await supabase.from(tabla).update({ anulado: false }).eq('id', idReg)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    cargar()
  }

  const dias = cfg?.dias_aviso ?? 10

  return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/vehiculos">← Clientes y vehículos</Link></p>
      <div className="encabezado">
        <div>
          <h1>{veh.placa} {veh.anulado && <span className="chip rojo">Anulado</span>}</h1>
          <p>{cli.nombre}{activos.length ? ` · ${activos.length} cilindro${activos.length > 1 ? 's' : ''}` : ''}</p>
        </div>
        <div className="acciones" style={{ marginTop: 0 }}>
          {puede('ordenes', 'editar') && abreOrdenes(perfil) && !veh.anulado && <Link className="boton" to={`/ordenes/nueva?vehiculo=${veh.id}`}>+ Abrir orden de trabajo</Link>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {veh.anulado && <Aviso tipo="info">Motivo de anulación: {veh.motivo_anulacion}</Aviso>}

      <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Vehículo</h2>
            {editar && <button className="sec chico" onClick={() => setEditV(vehiculoAForm(veh))}>Editar</button>}
          </div>
          <table><tbody>
            <tr><td>Tipo de kit</td><td>{veh.tipo_kit ?? '—'}</td></tr>
            <tr><td>Conversión</td><td>{fecha(veh.fecha_conversion)}</td></tr>
            <tr><td>Último mantenimiento</td><td>{fecha(veh.ult_mantenimiento)}</td></tr>
            <tr><td>Sucursal habitual</td><td>{nombreSucursal(veh.sucursal_id)}</td></tr>
            <tr><td>Observaciones</td><td>{veh.observaciones ?? '—'}</td></tr>
            <tr><td>Registrado</td><td>{fechaHora(veh.creado)}</td></tr>
          </tbody></table>
        </div>

        <div className="tarjeta">
          <h2>Próximos servicios</h2>
          <table><tbody>
            <tr>
              <td>Mantenimiento</td><td><ChipVence f={veh.prox_mantenimiento} aviso={dias} /></td>
              <td>{veh.prox_mantenimiento && <a className="boton chico" target="_blank" rel="noreferrer" href={enlaceWhatsapp(cli.whatsapp, mensajeWa('mantenimiento', veh.prox_mantenimiento))}>WhatsApp</a>}</td>
            </tr>
            {activos.map((c) => (
              <tr key={c.id}>
                <td>Recalificación cilindro {c.posicion}{c.tamano ? ` (${c.tamano})` : ''}</td><td><ChipVence f={c.prox_recalificacion} aviso={dias} /></td>
                <td>{c.prox_recalificacion && <a className="boton chico" target="_blank" rel="noreferrer" href={enlaceWhatsapp(cli.whatsapp, mensajeWa(activos.length > 1 ? `recalificación del cilindro ${c.posicion}${c.tamano ? ` (${c.tamano})` : ''}` : 'recalificación de cilindro', c.prox_recalificacion))}>WhatsApp</a>}</td>
              </tr>
            ))}
            {activos.length === 0 && <tr><td>Recalificación</td><td colSpan={2} className="ayuda">Registra el cilindro para calcularla.</td></tr>}
          </tbody></table>
          {avisos.length > 0 && <>
            <h3 style={{ margin: '12px 0 4px', fontSize: '.95rem' }}>Últimos avisos</h3>
            <table><tbody>{avisos.map((a) => (
              <tr key={a.id}><td>{fechaHora(a.creado)}</td><td>{a.tipo === 'mantenimiento' ? 'Mantenimiento' : 'Recalificación'}</td>
                <td><span className="chip">{({ avisado: 'Avisado', agendo: 'Agendó', no_responde: 'No responde', ya_no_tiene: 'Ya no tiene el vehículo', otro: 'Otro' } as Record<string, string>)[a.resultado]}</span>{a.nota && <div className="ayuda">{a.nota}</div>}</td></tr>
            ))}</tbody></table>
          </>}
          <p className="ayuda">El resultado de cada aviso (avisado, agendó, no responde…) se anota en <Link to="/seguimiento">Por avisar</Link>.</p>
        </div>

        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Cliente {cli.anulado && <span className="chip rojo">Anulado</span>}</h2>
            {editar && <button className="sec chico" onClick={() => setEditC(clienteAForm(cli))}>Editar</button>}
          </div>
          <table><tbody>
            <tr><td>Nombre</td><td>{cli.nombre}</td></tr>
            <tr><td>WhatsApp</td><td><a href={enlaceWhatsapp(cli.whatsapp, '')} target="_blank" rel="noreferrer">{cli.whatsapp}</a></td></tr>
            <tr><td>Cómo nos conoció</td><td>{cli.origen ?? '—'}</td></tr>
            <tr><td>Tipo</td><td>{cli.tipo ?? '—'}</td></tr>
            <tr><td>Observaciones</td><td>{cli.observaciones ?? '—'}</td></tr>
          </tbody></table>
          <h3 style={{ marginTop: 14 }}>Otros vehículos del cliente</h3>
          {otros.length === 0 ? <p className="ayuda">Ninguno.</p> : (
            <ul style={{ paddingLeft: 18, margin: '0 0 8px' }}>
              {otros.map((o) => <li key={o.id}><Link to={`/vehiculos/${o.id}`}>{o.placa}</Link>  {o.anulado && '(anulado)'}</li>)}
            </ul>
          )}
          {editar && <button className="sec chico" onClick={() => setOtroVeh(vehiculoVacio(perfil?.rol === 'socio' ? '' : perfil?.sucursal_id ?? ''))}>+ Agregar otro vehículo</button>}
        </div>
      </div>

      <div className="tarjeta">
        <div className="encabezado" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Cilindros</h2>
          {editar && <button className="sec chico" onClick={() => setEditCil({ id: null, datos: cilindroVacio() })}>+ Agregar cilindro</button>}
        </div>
        <div className="tabla-env">
          <table>
            <thead><tr><th>#</th><th>Tamaño</th><th>N° de cilindro</th><th>Última recalificación</th><th>Próxima recalificación</th><th></th></tr></thead>
            <tbody>
              {cilindros.length === 0 ? <tr><td colSpan={6} className="vacio">Sin cilindros registrados.</td></tr> : cilindros.map((c) => (
                <tr key={c.id} className={c.activo ? '' : 'anulado'} title={c.activo ? '' : `Retirado: ${c.motivo_baja ?? ''}`}>
                  <td>{c.posicion}</td>
                  <td>{c.tamano ?? '—'}</td>
                  <td>{c.nro_serie ?? '—'}</td>
                  <td>{fecha(c.ult_recalificacion)}{!c.ult_recalificacion && c.activo && <span className="ayuda"> (se cuenta desde la conversión)</span>}</td>
                  <td>{c.activo ? <ChipVence f={c.prox_recalificacion} aviso={dias} /> : <span className="ayuda">Retirado: {c.motivo_baja}</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {c.activo && editar && <>
                      <button className="sec chico" onClick={() => setEditCil({ id: c.id, datos: { tamano: c.tamano ?? '', nro_serie: c.nro_serie ?? '', ult_recalificacion: c.ult_recalificacion ?? '' } })}>Editar</button>{' '}
                      <button className="sec chico" onClick={() => { setMotivoCil(''); setRetirarCil(c) }}>Retirar</button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ayuda">Al recalificar un cilindro, edítalo y pon la nueva fecha: su próxima recalificación se calcula sola. Si cambian un cilindro, retira el viejo (con motivo) y agrega el nuevo.</p>
      </div>

      <div className="tarjeta">
        <h2>Historial de órdenes (ambas sucursales)</h2>
        {historial.length === 0 ? <p className="ayuda" style={{ margin: 0 }}>Este vehículo todavía no tiene órdenes.</p> : (
          <div className="tabla-env"><table>
            <thead><tr><th>N°</th><th>Fecha</th><th>Sucursal</th><th>Servicio</th><th>Técnico</th><th>Estado</th></tr></thead>
            <tbody>{historial.map((h) => (
              <tr key={h.id} className={(h.propia && puede('ordenes') ? 'clic' : '') + (h.anulado ? ' anulado' : '')} onClick={() => h.propia && puede('ordenes') && nav(`/ordenes/${h.id}`)}>
                <td>{h.numero}</td><td>{fechaHora(h.fecha)}</td><td>{h.sucursal}</td><td>{h.servicio}</td><td>{h.tecnico ?? '—'}</td>
                <td><ChipEstado estado={h.estado} anulado={h.anulado} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      {esSocio && (
        <div className="tarjeta">
          <h2>Anulaciones (solo socios)</h2>
          <p className="ayuda">En la app nada se borra: se anula con un motivo y queda en la auditoría.</p>
          <div className="acciones">
            {veh.anulado
              ? <button className="sec" onClick={() => reactivar('vehiculos', veh.id)}>Reactivar vehículo</button>
              : <button className="peligro" onClick={() => setAnular('vehiculo')}>Anular vehículo</button>}
            {cli.anulado
              ? <button className="sec" onClick={() => reactivar('clientes', cli.id)}>Reactivar cliente</button>
              : <button className="peligro" onClick={() => setAnular('cliente')}>Anular cliente</button>}
          </div>
        </div>
      )}

      {editV && (
        <Modal titulo={`Editar vehículo ${veh.placa}`} onCerrar={() => setEditV(null)}>
          <form onSubmit={guardarVehiculo}>
            <FormVehiculo v={editV} set={setEditV} sucursales={sucursales} listas={listas} />
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setEditV(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {editCil && (
        <Modal titulo={editCil.id ? 'Editar cilindro' : `Nuevo cilindro para ${veh.placa}`} onCerrar={() => setEditCil(null)}>
          <form onSubmit={guardarCilindro}>
            <CamposCilindro c={editCil.datos} set={(d) => setEditCil({ ...editCil, datos: d })} listas={listas} />
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setEditCil(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {retirarCil && (
        <Modal titulo={`Retirar cilindro ${retirarCil.posicion}${retirarCil.tamano ? ` (${retirarCil.tamano})` : ''}`} onCerrar={() => setRetirarCil(null)}>
          <form onSubmit={confirmarRetiro}>
            <label>Motivo *</label>
            <textarea required rows={3} value={motivoCil} onChange={(e) => setMotivoCil(e.target.value)} placeholder="Ej: se cambió por un cilindro nuevo, cilindro rechazado en la recalificación…" />
            <p className="ayuda">El cilindro no se borra: queda en el historial como retirado.</p>
            <div className="acciones"><button>Retirar</button><button type="button" className="sec" onClick={() => setRetirarCil(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {editC && (
        <Modal titulo="Editar cliente" onCerrar={() => setEditC(null)}>
          <form onSubmit={guardarCliente}>
            <FormCliente c={editC} set={setEditC} listas={listas} />
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setEditC(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {otroVeh && (
        <Modal titulo={`Nuevo vehículo de ${cli.nombre}`} onCerrar={() => setOtroVeh(null)}>
          <form onSubmit={agregarOtro}>
            <FormVehiculo v={otroVeh} set={setOtroVeh} sucursales={sucursales} listas={listas} />
            <h3 style={{ marginTop: 18 }}>Cilindros</h3>
            <FormCilindros lista={otroCils} set={setOtroCils} listas={listas} />
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setOtroVeh(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {anular && (
        <Modal titulo={anular === 'vehiculo' ? `Anular vehículo ${veh.placa}` : `Anular cliente ${cli.nombre}`} onCerrar={() => setAnular(null)}>
          <form onSubmit={confirmarAnulacion}>
            <label>Motivo *</label>
            <textarea required rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: registro duplicado, el cliente vendió el vehículo…" />
            <div className="acciones"><button>Anular</button><button type="button" className="sec" onClick={() => setAnular(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}
