import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, supabaseCrearUsuarios } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { fechaHora, mensajeError } from '../../lib/formato'
import { PUESTOS, ROLES, type Perfil, type Puesto, type Rol } from '../../types'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'
import MatrizPermisos from '../../components/MatrizPermisos'
import EnviarCredenciales from '../../components/EnviarCredenciales'
import { generarClave } from '../../lib/claves'
import { permisosPorPuesto, permisosPorRol, resumenPermisos, type Permisos } from '../../lib/permisos'

interface FormNuevo { nombre: string; email: string; telefono: string; rol: Rol; sucursal_id: string; permisos: Permisos; puesto: Puesto | '' }

export default function Usuarios() {
  const { perfil: yo, sucursales, nombreSucursal, recargar } = useAuth()
  const [usuarios, setUsuarios] = useState<Perfil[]>([])
  const [nuevo, setNuevo] = useState<FormNuevo | null>(null)
  const [editar, setEditar] = useState<Perfil | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error' | 'info'; m: string } | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [cred, setCred] = useState<{ nombre: string; correo: string; clave: string; telefono: string | null; nuevo: boolean } | null>(null)
  const [solic, setSolic] = useState<{ id: string; correo: string; usuario_id: string | null; nota: string | null; creado: string }[]>([])

  const cargar = useCallback(async () => {
    const [{ data }, sl] = await Promise.all([
      supabase.from('profiles').select('*').order('activo', { ascending: false }).order('nombre'),
      supabase.from('solicitudes_clave').select('id, correo, usuario_id, nota, creado').eq('estado', 'pendiente').order('creado'),
    ])
    setUsuarios((data as Perfil[]) ?? []); setSolic((sl.data as typeof solic) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  async function crear(e: FormEvent) {
    e.preventDefault()
    const f = nuevo!
    if (f.rol !== 'socio' && !f.sucursal_id) return setMsg({ t: 'error', m: 'Elige la sucursal del usuario.' })
    setGuardando(true); setMsg(null)
    try {
      // 1) Se crea la cuenta de ingreso en la base (archivo 17): sin correos de confirmación
      const clave = generarClave()
      let nuevoId: string | undefined
      const r = await supabase.rpc('crear_usuario', { p_correo: f.email.trim().toLowerCase(), p_clave: clave, p_nombre: f.nombre.trim() })
      if (!r.error) nuevoId = r.data as string
      else if (/crear_usuario/.test(r.error.message) && /function|find|exist/i.test(r.error.message)) {
        // todavía no se pegó el archivo 17: forma anterior (con el SEGUNDO cliente, no toca la sesión del socio)
        const { data, error } = await supabaseCrearUsuarios.auth.signUp({
          email: f.email.trim().toLowerCase(),
          password: clave,
          options: { data: { nombre: f.nombre.trim() } },
        })
        if (error) throw error
        nuevoId = data.user?.id
        if (!nuevoId || (data.user?.identities && data.user.identities.length === 0)) throw new Error('User already registered')
        await supabaseCrearUsuarios.auth.signOut({ scope: 'local' })
      } else throw r.error
      // 2) El trigger ya creó su perfil como "ayudante"; el socio le asigna rol y sucursal
      const { error: e2 } = await supabase.from('profiles')
        .update({ nombre: f.nombre.trim(), telefono: f.telefono.trim() || null, rol: f.rol, sucursal_id: f.rol === 'socio' ? null : f.sucursal_id, permisos: f.rol === 'socio' ? {} : f.permisos, puesto: f.rol === 'socio' ? null : f.puesto || null })
        .eq('id', nuevoId)
      if (e2) throw e2
      const { error: e3 } = await supabase.rpc('marcar_clave_temporal', { p_usuario: nuevoId })
      if (e3) throw e3
      setMsg({ t: 'ok', m: `Usuario ${f.nombre} creado. Envíale sus datos por correo o WhatsApp.` })
      setCred({ nombre: f.nombre.trim(), correo: f.email.trim().toLowerCase(), clave, telefono: f.telefono.trim() || null, nuevo: true })
      setNuevo(null); cargar()
    } catch (err) {
      setMsg({ t: 'error', m: mensajeError(err) })
    } finally {
      setGuardando(false)
    }
  }

  async function guardarEdicion(e: FormEvent) {
    e.preventDefault()
    const u = editar!
    if (u.rol !== 'socio' && !u.sucursal_id) return setMsg({ t: 'error', m: 'Elige la sucursal del usuario.' })
    const { error } = await supabase.from('profiles')
      .update({ nombre: u.nombre, telefono: u.telefono, rol: u.rol, sucursal_id: u.rol === 'socio' ? null : u.sucursal_id, activo: u.activo, permisos: u.rol === 'socio' ? {} : u.permisos, puesto: u.rol === 'socio' ? null : u.puesto || null })
      .eq('id', u.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setEditar(null); setMsg({ t: 'ok', m: 'Usuario actualizado.' }); cargar()
    if (u.id === yo?.id) recargar()
  }

  async function restablecer(u: Perfil) {
    if (!u.email) return
    if (!confirm(`¿Generar una nueva contraseña temporal para ${u.nombre}? La contraseña actual dejará de funcionar.`)) return
    const { data, error } = await supabase.rpc('restablecer_clave', { p_usuario: u.id })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setCred({ nombre: u.nombre ?? '', correo: u.email, clave: String(data), telefono: u.telefono, nuevo: false })
    setMsg({ t: 'ok', m: `Nueva contraseña temporal para ${u.nombre}. Envíasela por correo o WhatsApp.` }); cargar()
  }
  async function descartar(id: string) {
    const { error } = await supabase.rpc('descartar_solicitud', { p_id: id })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    cargar()
  }

  const etiquetaRol = (r: Rol) => ROLES.find((x) => x.valor === r)?.etiqueta ?? r

  return (
    <>
      <div className="encabezado">
        <div><h1>Usuarios</h1><p>Cada persona entra con su propio correo y contraseña</p></div>
        <button onClick={() => setNuevo({ nombre: '', email: '', telefono: '', rol: 'secretaria', sucursal_id: '', permisos: permisosPorRol('secretaria'), puesto: '' })}>+ Crear usuario</button>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      {solic.length > 0 && (
        <div className="tarjeta solicitudes">
          <h2>Pidieron restablecer su contraseña ({solic.length})</h2>
          <div className="tabla-env"><table>
            <thead><tr><th>Persona</th><th>Correo</th><th>Nota</th><th>Pidió</th><th></th></tr></thead>
            <tbody>{solic.map((x) => { const u = usuarios.find((y) => y.id === x.usuario_id); return (
              <tr key={x.id}><td><strong>{u?.nombre ?? '—'}</strong>{u && !u.activo && <div className="ayuda">Usuario desactivado</div>}</td><td>{x.correo}</td><td>{x.nota ?? '—'}</td><td>{fechaHora(x.creado)}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{u && <button className="chico" onClick={() => restablecer(u)}>Restablecer</button>}{' '}<button className="sec chico" onClick={() => descartar(x.id)}>Descartar</button></td></tr>) })}</tbody>
          </table></div>
          <p className="ayuda">Llegan desde el botón "Olvidé mi contraseña" de la pantalla de ingreso. Si no reconoces la solicitud, descártala.</p>
        </div>
      )}

      <div className="tabla-env">
        <table>
          <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Sucursal</th><th>Módulos</th><th>Estado</th><th>Creado</th><th></th></tr></thead>
          <tbody>
            {usuarios.map((u) => (
              <tr key={u.id} className={u.activo ? '' : 'anulado'}>
                <td><strong>{u.nombre}</strong> {u.debe_cambiar_clave && <span className="chip amarillo" title="Todavía no eligió su propia contraseña">Clave temporal</span>} {u.es_principal && <span className="chip negro">Admin. principal</span>} {u.id === yo?.id && <span className="chip">Tú</span>}</td>
                <td>{u.email}</td>
                <td>{etiquetaRol(u.rol)}{u.puesto && <div className="ayuda">{PUESTOS.find((x) => x.valor === u.puesto)?.etiqueta}</div>}</td>
                <td>{u.rol === 'socio' ? 'Ambas' : u.sucursal_id ? nombreSucursal(u.sucursal_id) : <span className="chip rojo">Sin asignar</span>}</td>
                <td>{u.rol === 'socio' ? <span className="chip negro">Todos</span> : <span className="ayuda">{resumenPermisos(u.permisos ?? {})}</span>}</td>
                <td>{u.activo ? <span className="chip verde">Activo</span> : <span className="chip">Desactivado</span>}</td>
                <td>{fechaHora(u.creado)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="sec chico" onClick={() => setEditar({ ...u })}>Editar</button>{' '}
                  {u.id !== yo?.id && !(u.es_principal) && <button className="sec chico" onClick={() => restablecer(u)}>Restablecer contraseña</button>}
                  {u.fondo_personal && <>{' '}<button className="sec chico" title="Vuelve a mostrarle el fondo de la empresa" onClick={async () => {
                    if (!confirm(`¿Quitar el fondo personal de ${u.nombre} y mostrarle el de la empresa?`)) return
                    const { error } = await supabase.rpc('restablecer_fondo', { p_usuario: u.id })
                    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
                    setMsg({ t: 'ok', m: `${u.nombre} vuelve a ver el fondo de la empresa.` }); cargar()
                  }}>Restablecer fondo</button></>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ayuda">Los usuarios no se borran: se desactivan, y así su historial queda guardado. Al administrador principal no se le puede quitar el rol de socio.</p>

      {cred && <EnviarCredenciales {...cred} onCerrar={() => setCred(null)} />}
      {nuevo && (
        <Modal titulo="Crear usuario" onCerrar={() => setNuevo(null)}>
          <form onSubmit={crear}>
            <div className="campos">
              <div className="campo"><label>Nombre *</label><input required value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} /></div>
              <div className="campo"><label>Correo *</label><input type="email" required value={nuevo.email} onChange={(e) => setNuevo({ ...nuevo, email: e.target.value })} /></div>
              <div className="campo"><label>WhatsApp</label><input value={nuevo.telefono} onChange={(e) => setNuevo({ ...nuevo, telefono: e.target.value })} placeholder="70012345" /><div className="ayuda">Para enviarle sus datos. La contraseña la genera el sistema.</div></div>
              <div className="campo"><label>Rol *</label>
                <select value={nuevo.rol} onChange={(e) => { const r = e.target.value as Rol; setNuevo({ ...nuevo, rol: r, permisos: permisosPorRol(r) }) }}>
                  {ROLES.map((r) => <option key={r.valor} value={r.valor}>{r.etiqueta}</option>)}
                </select>
              </div>
              {nuevo.rol !== 'socio' && (
                <div className="campo"><label>Puesto</label>
                  <select value={nuevo.puesto} onChange={(e) => { const x = e.target.value as Puesto | ''; setNuevo({ ...nuevo, puesto: x, permisos: x ? permisosPorPuesto(x) : permisosPorRol(nuevo.rol) }) }}>
                    <option value="">Sin puesto (permisos del rol)</option>{PUESTOS.map((x) => <option key={x.valor} value={x.valor}>{x.etiqueta}</option>)}
                  </select>{nuevo.puesto && <div className="ayuda">{PUESTOS.find((x) => x.valor === nuevo.puesto)?.ayuda}</div>}
                </div>
              )}
              {nuevo.rol !== 'socio' && (
                <div className="campo"><label>Sucursal *</label>
                  <select required value={nuevo.sucursal_id} onChange={(e) => setNuevo({ ...nuevo, sucursal_id: e.target.value })}>
                    <option value="">Elegir…</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                  </select>
                </div>
              )}
            </div>
            <h3 style={{ marginTop: 16 }}>Módulos que puede ver y modificar</h3>
            <MatrizPermisos permisos={nuevo.permisos} rol={nuevo.rol} set={(p) => setNuevo({ ...nuevo, permisos: p })} />
            <div className="acciones"><button disabled={guardando}>{guardando ? 'Creando…' : 'Crear usuario'}</button><button type="button" className="sec" onClick={() => setNuevo(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}

      {editar && (
        <Modal titulo={`Editar a ${editar.nombre}`} onCerrar={() => setEditar(null)}>
          <form onSubmit={guardarEdicion}>
            <div className="campos">
              <div className="campo"><label>Nombre</label><input required value={editar.nombre ?? ''} onChange={(e) => setEditar({ ...editar, nombre: e.target.value })} /></div>
              <div className="campo"><label>Teléfono</label><input value={editar.telefono ?? ''} onChange={(e) => setEditar({ ...editar, telefono: e.target.value })} /></div>
              <div className="campo"><label>Rol</label>
                <select value={editar.rol} disabled={editar.es_principal} onChange={(e) => { const r = e.target.value as Rol; setEditar({ ...editar, rol: r, permisos: permisosPorRol(r) }) }}>
                  {ROLES.map((r) => <option key={r.valor} value={r.valor}>{r.etiqueta}</option>)}
                </select>
              </div>
              {editar.rol !== 'socio' && (
                <div className="campo"><label>Puesto</label>
                  <select value={editar.puesto ?? ''} onChange={(e) => { const x = e.target.value as Puesto | ''; setEditar({ ...editar, puesto: x || null, permisos: x ? permisosPorPuesto(x) : permisosPorRol(editar.rol) }) }}>
                    <option value="">Sin puesto (permisos del rol)</option>{PUESTOS.map((x) => <option key={x.valor} value={x.valor}>{x.etiqueta}</option>)}
                  </select>{editar.puesto && <div className="ayuda">{PUESTOS.find((x) => x.valor === editar.puesto)?.ayuda}</div>}
                </div>
              )}
              {editar.rol !== 'socio' && (
                <div className="campo"><label>Sucursal</label>
                  <select value={editar.sucursal_id ?? ''} onChange={(e) => setEditar({ ...editar, sucursal_id: e.target.value || null })}>
                    <option value="">Elegir…</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                  </select>
                </div>
              )}
              {!editar.es_principal && editar.id !== yo?.id && (
                <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={editar.activo} onChange={(e) => setEditar({ ...editar, activo: e.target.checked })} /> Usuario activo</label></div>
              )}
            </div>
            <h3 style={{ marginTop: 16 }}>Módulos que puede ver y modificar</h3>
            <MatrizPermisos permisos={editar.permisos ?? {}} rol={editar.rol} set={(p) => setEditar({ ...editar, permisos: p })} />
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setEditar(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}
