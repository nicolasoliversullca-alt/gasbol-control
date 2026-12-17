import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'

export default function SinAcceso({ motivo }: { motivo: 'inactivo' | 'sin-sucursal' | 'rol' }) {
  const { salir } = useAuth()
  const textos = {
    inactivo: ['Usuario desactivado', 'Tu usuario está desactivado. Habla con un socio de GasBol.'],
    'sin-sucursal': ['Falta asignarte una sucursal', 'Tu usuario ya existe, pero un socio todavía no te asignó rol y sucursal. Avísale y vuelve a entrar.'],
    rol: ['Sin permiso', 'Tu rol no tiene acceso a esta pantalla.'],
  }[motivo]
  return (
    <div className={motivo === 'rol' ? '' : 'centro'}>
      <div className="tarjeta" style={{ maxWidth: 480 }}>
        <h2>{textos[0]}</h2>
        <p>{textos[1]}</p>
        <div className="acciones">
          {motivo === 'rol' ? <Link className="boton sec" to="/">Volver al inicio</Link> : <button className="sec" onClick={salir}>Cerrar sesión</button>}
        </div>
      </div>
    </div>
  )
}
