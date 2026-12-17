import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { useIdentidad } from '../hooks/useIdentidad'
import Modal from './Modal'
import FondoPersonal from './FondoPersonal'

/** Primer ingreso: invita a elegir un fondo de trabajo propio (se puede saltar) */
export default function Bienvenida() {
  const { perfil, recargar } = useAuth()
  const { empresa } = useIdentidad()
  const [cerrado, setCerrado] = useState(false)
  if (cerrado || !perfil) return null
  async function ahoraNo() { setCerrado(true); await supabase.rpc('marcar_bienvenida'); recargar() }
  return (
    <Modal titulo={`¡Bienvenido a ${empresa.nombre}, ${perfil.nombre?.split(' ')[0] ?? ''}!`} onCerrar={ahoraNo}>
      <p style={{ marginTop: 0 }}>Si quieres, elige una imagen de fondo para tu espacio de trabajo. Si no eliges ninguna, verás el fondo de la empresa. Puedes cambiarlo cuando quieras en <strong>Mi cuenta</strong>.</p>
      <FondoPersonal alTerminar={() => setCerrado(true)} />
      <div className="acciones"><button type="button" className="sec" onClick={ahoraNo}>Ahora no</button></div>
    </Modal>
  )
}
