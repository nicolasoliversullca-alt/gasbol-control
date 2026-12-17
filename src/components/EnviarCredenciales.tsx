import { useState } from 'react'
import Modal from './Modal'
import { asuntoCredenciales, mensajeCredenciales, urlGmail, urlWhatsapp } from '../lib/claves'

/** Muestra el usuario y la contraseña temporal con botones para enviarlos por correo o WhatsApp */
export default function EnviarCredenciales({ nombre, correo, clave, telefono, nuevo, onCerrar }: {
  nombre: string; correo: string; clave: string; telefono?: string | null; nuevo: boolean; onCerrar: () => void
}) {
  const [tel, setTel] = useState(telefono ?? '')
  const [copiado, setCopiado] = useState('')
  const msg = mensajeCredenciales(nombre, correo, clave, nuevo)
  async function copiar(t: string, que: string) {
    try { await navigator.clipboard.writeText(t); setCopiado(que) } catch { setCopiado('') }
    setTimeout(() => setCopiado(''), 2500)
  }
  return (
    <Modal titulo={nuevo ? `Usuario creado: ${nombre}` : `Contraseña restablecida: ${nombre}`} onCerrar={onCerrar}>
      <p style={{ marginTop: 0 }}>Envíale estos datos. Al entrar, la app le pedirá que cambie la contraseña.</p>
      <div className="resumen-factura credenciales">
        <div><span>Usuario</span><strong>{correo}</strong></div>
        <div><span>Contraseña temporal</span><strong className="clave">{clave}</strong></div>
      </div>
      <div className="acciones">
        <a className="boton" href={urlGmail(correo, asuntoCredenciales(nuevo), msg)} target="_blank" rel="noreferrer">Enviar por correo</a>
        <a className="boton verde" href={urlWhatsapp(tel, msg)} target="_blank" rel="noreferrer">Enviar por WhatsApp</a>
        <button type="button" className="sec" onClick={() => copiar(msg, 'mensaje')}>{copiado === 'mensaje' ? '¡Copiado!' : 'Copiar mensaje'}</button>
        <button type="button" className="sec" onClick={() => copiar(clave, 'clave')}>{copiado === 'clave' ? '¡Copiada!' : 'Copiar contraseña'}</button>
      </div>
      <div className="campo" style={{ maxWidth: 260, marginTop: 10 }}><label>WhatsApp de {nombre.split(' ')[0] || 'la persona'}</label>
        <input value={tel} onChange={(e) => setTel(e.target.value)} placeholder="70012345" />
        <div className="ayuda">Si lo dejas vacío, WhatsApp te deja elegir el contacto.</div></div>
      <details style={{ marginTop: 8 }}><summary className="ayuda" style={{ cursor: 'pointer' }}>Ver el mensaje</summary>
        <pre className="mensaje-cred">{msg}</pre></details>
      <p className="ayuda">"Enviar por correo" abre tu Gmail con el mensaje ya escrito: solo presiona Enviar. Esta contraseña no se vuelve a mostrar; si se pierde, usa "Restablecer contraseña".</p>
      <div className="acciones"><button type="button" className="sec" onClick={onCerrar}>Listo</button></div>
    </Modal>
  )
}
