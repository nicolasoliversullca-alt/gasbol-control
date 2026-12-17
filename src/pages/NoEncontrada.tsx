import { Link } from 'react-router-dom'

export default function NoEncontrada() {
  return (
    <div className="tarjeta" style={{ maxWidth: 480 }}>
      <h2>Página no encontrada</h2>
      <p>La dirección no existe.</p>
      <Link className="boton sec" to="/">Ir al inicio</Link>
    </div>
  )
}
