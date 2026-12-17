import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { mensajeError } from '../lib/formato'
import Aviso from '../components/Aviso'
import { ROLES } from '../types'
import FondoPersonal from '../components/FondoPersonal'

export default function MiCuenta() {
  const { perfil, recargar, nombreSucursal } = useAuth()
  const [nombre, setNombre] = useState(perfil?.nombre ?? '')
  const [telefono, setTelefono] = useState(perfil?.telefono ?? '')
  const [clave, setClave] = useState('')
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)

  if (!perfil) return null

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('profiles').update({ nombre, telefono }).eq('id', perfil!.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    await recargar()
    setMsg({ t: 'ok', m: 'Datos guardados.' })
  }

  async function cambiarClave(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.auth.updateUser({ password: clave })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setClave('')
    setMsg({ t: 'ok', m: 'Contraseña cambiada.' })
  }

  return (
    <>
      <div className="encabezado"><div><h1>Mi cuenta</h1><p>{perfil.email}</p></div>
        <Link className="boton sec" to="/manuales">{perfil.rol === 'socio' ? 'Manuales' : 'Mi manual'}</Link></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <form className="tarjeta" onSubmit={guardar} style={{ maxWidth: 640 }}>
        <h2>Mis datos</h2>
        <div className="campos">
          <div className="campo"><label>Nombre</label><input value={nombre} onChange={(e) => setNombre(e.target.value)} required /></div>
          <div className="campo"><label>Teléfono</label><input value={telefono} onChange={(e) => setTelefono(e.target.value)} /></div>
          <div className="campo"><label>Rol</label><input value={ROLES.find((r) => r.valor === perfil.rol)?.etiqueta} disabled /></div>
          <div className="campo"><label>Sucursal</label><input value={perfil.rol === 'socio' ? 'Ambas' : nombreSucursal(perfil.sucursal_id)} disabled /></div>
        </div>
        <p className="ayuda">El rol y la sucursal solo los cambia un socio.</p>
        <div className="acciones"><button>Guardar</button></div>
      </form>
      <div className="tarjeta" style={{ maxWidth: 640 }}>
        <h2>Mi fondo de trabajo</h2>
        <FondoPersonal alTerminar={(m) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }} />
      </div>
      <form className="tarjeta" onSubmit={cambiarClave} style={{ maxWidth: 640 }}>
        <h2>Cambiar contraseña</h2>
        <div className="campos">
          <div className="campo"><label>Nueva contraseña</label><input type="password" minLength={6} required value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="new-password" /></div>
        </div>
        <div className="acciones"><button>Cambiar</button></div>
      </form>
    </>
  )
}
