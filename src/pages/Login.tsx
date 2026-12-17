import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { mensajeError } from '../lib/formato'
import Logo from '../components/Logo'
import Aviso from '../components/Aviso'
import { useIdentidad } from '../hooks/useIdentidad'
import { estiloFondo } from '../lib/identidad'

export default function Login() {
  const { session, cargando } = useAuth()
  const { empresa, fondo, logo } = useIdentidad()
  const nav = useNavigate()
  const loc = useLocation() as { state?: { desde?: string } }
  const [email, setEmail] = useState('')
  const [clave, setClave] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [olvido, setOlvido] = useState(false)
  const [nota, setNota] = useState('')
  const [pedido, setPedido] = useState(false)

  if (!cargando && session) return <Navigate to={loc.state?.desde ?? '/'} replace />

  async function entrar(e: FormEvent) {
    e.preventDefault()
    setError('')
    setEnviando(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: clave })
    setEnviando(false)
    if (error) return setError(navigator.onLine === false || /fetch|network|Failed/i.test(error.message)
      ? 'Sin Internet. Para entrar por primera vez en este equipo se necesita conexión. Si ya habías entrado antes, no cierres sesión: la app sigue funcionando sin Internet.'
      : mensajeError(error))
    nav(loc.state?.desde ?? '/', { replace: true })
  }

  async function pedirRestablecer(e: FormEvent) {
    e.preventDefault(); setError(''); setEnviando(true)
    const { error } = await supabase.rpc('solicitar_restablecer', { p_correo: email.trim(), p_nota: nota })
    setEnviando(false)
    if (error) return setError(mensajeError(error))
    setPedido(true)
  }

  return (
    <div className={'centro ingreso' + (fondo ? ' con-fondo' : '')}>
      {fondo && <div className="capa-fondo" style={{ ...estiloFondo(fondo, empresa.fondo_ajuste, empresa.fondo_posicion), backgroundAttachment: 'scroll' }} />}
      <form className="tarjeta" style={{ width: '100%', maxWidth: 400 }} onSubmit={olvido ? pedirRestablecer : entrar}>
        <div style={{ textAlign: 'center', marginBottom: 18 }}>
          {logo('principal') ? <img src={logo('principal')!} alt={empresa.nombre} className="logo-ingreso" /> : <Logo claro />}
          {empresa.lema && <div className="ayuda" style={{ marginTop: 6 }}>{empresa.lema}</div>}
        </div>
        <Aviso tipo="error">{error}</Aviso>
        {olvido ? (pedido ? (
          <>
            <Aviso tipo="ok">Listo. Si el correo tiene una cuenta, el administrador recibió tu pedido y te enviará una contraseña temporal por correo o WhatsApp. Al entrar con ella, la app te pedirá elegir una nueva.</Aviso>
            <button type="button" className="sec" style={{ width: '100%', justifyContent: 'center' }} onClick={() => { setOlvido(false); setPedido(false) }}>Volver a ingresar</button>
          </>
        ) : (
          <>
            <h2 style={{ textAlign: 'center' }}>Olvidé mi contraseña</h2>
            <p className="ayuda" style={{ textAlign: 'center', marginTop: 0 }}>Escribe tu correo. El administrador recibirá tu pedido y te enviará una contraseña temporal.</p>
            <div className="campo" style={{ marginBottom: 12 }}>
              <label htmlFor="email">Correo</label>
              <input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="nota">Mensaje para el administrador (opcional)</label>
              <input id="nota" maxLength={300} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej: soy Rosa de Mutualista" />
            </div>
            <button type="submit" disabled={enviando} style={{ width: '100%', justifyContent: 'center', marginTop: 16 }}>{enviando ? 'Enviando…' : 'Enviar pedido'}</button>
            <div style={{ textAlign: 'center', marginTop: 12 }}><button type="button" className="sec chico" onClick={() => { setOlvido(false); setError('') }}>Volver</button></div>
          </>
        )) : (
          <>
            <div className="campo" style={{ marginBottom: 12 }}>
              <label htmlFor="email">Correo</label>
              <input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="clave">Contraseña</label>
              <input id="clave" type="password" autoComplete="current-password" required value={clave} onChange={(e) => setClave(e.target.value)} />
            </div>
            <button type="submit" disabled={enviando} style={{ width: '100%', justifyContent: 'center', marginTop: 16 }}>
              {enviando ? 'Entrando…' : 'Entrar'}
            </button>
            <div style={{ textAlign: 'center', marginTop: 14 }}>
              <button type="button" className="sec chico" onClick={() => { setOlvido(true); setError('') }}>Olvidé mi contraseña</button>
            </div>
          </>
        )}
      </form>
    </div>
  )
}
