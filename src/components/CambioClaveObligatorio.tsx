import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { useIdentidad } from '../hooks/useIdentidad'
import { estiloFondo } from '../lib/identidad'
import { mensajeError } from '../lib/formato'
import Logo from './Logo'
import Aviso from './Aviso'

/** Primer ingreso o contraseña restablecida: hay que elegir una contraseña propia antes de usar la app */
export default function CambioClaveObligatorio() {
  const { perfil, recargar, salir } = useAuth()
  const { empresa, fondo, logo } = useIdentidad()
  const [a, setA] = useState(''); const [b, setB] = useState('')
  const [ver, setVer] = useState(false)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const reglas = [[a.length >= 8, 'Al menos 8 caracteres'], [/[A-Za-z]/.test(a) && /\d/.test(a), 'Letras y números'], [a.length > 0 && a === b, 'Las dos son iguales']] as [boolean, string][]
  async function guardar(e: FormEvent) {
    e.preventDefault(); setError('')
    if (reglas.some(([ok]) => !ok)) return setError('Revisa los requisitos de la contraseña')
    setOcupado(true)
    const { error } = await supabase.rpc('cambiar_mi_clave', { p_nueva: a })
    setOcupado(false)
    if (error) return setError(mensajeError(error))
    await recargar()
  }
  return (
    <div className={'centro ingreso' + (fondo ? ' con-fondo' : '')}>
      {fondo && <div className="capa-fondo" style={{ ...estiloFondo(fondo, empresa.fondo_ajuste, empresa.fondo_posicion), backgroundAttachment: 'scroll' }} />}
      <form className="tarjeta" style={{ width: '100%', maxWidth: 420 }} onSubmit={guardar}>
        <div style={{ textAlign: 'center', marginBottom: 12 }}>{logo('principal') ? <img src={logo('principal')!} alt={empresa.nombre} className="logo-ingreso" /> : <Logo claro />}</div>
        <h2 style={{ textAlign: 'center' }}>Elige tu contraseña</h2>
        <p className="ayuda" style={{ textAlign: 'center', marginTop: 0 }}>Hola {perfil?.nombre?.split(' ')[0]}: estás usando una contraseña temporal. Para seguir, elige una contraseña propia que solo tú conozcas.</p>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div className="campo" style={{ marginBottom: 10 }}><label>Nueva contraseña</label><input type={ver ? 'text' : 'password'} autoComplete="new-password" required value={a} onChange={(e) => setA(e.target.value)} /></div>
        <div className="campo"><label>Repite la contraseña</label><input type={ver ? 'text' : 'password'} autoComplete="new-password" required value={b} onChange={(e) => setB(e.target.value)} /></div>
        <label style={{ fontWeight: 400, marginTop: 8 }}><input type="checkbox" style={{ width: 'auto' }} checked={ver} onChange={(e) => setVer(e.target.checked)} /> Mostrar</label>
        <ul className="reglas">{reglas.map(([ok, t]) => <li key={t} className={ok ? 'cumple' : ''}>{ok ? '✓' : '•'} {t}</li>)}</ul>
        <button disabled={ocupado} style={{ width: '100%', justifyContent: 'center' }}>{ocupado ? 'Guardando…' : 'Guardar y entrar'}</button>
        <div style={{ textAlign: 'center', marginTop: 10 }}><button type="button" className="sec chico" onClick={salir}>Cerrar sesión</button></div>
      </form>
    </div>
  )
}
