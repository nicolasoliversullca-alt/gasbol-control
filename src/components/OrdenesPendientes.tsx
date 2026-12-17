import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { listar, type Operacion } from '../lib/offline/cola'
import { escuchar } from '../lib/offline/red'

/** Órdenes y ventas registradas sin Internet que aún no confirma el servidor */
export default function OrdenesPendientes() {
  const { session } = useAuth()
  const [ops, setOps] = useState<Operacion[]>([])
  useEffect(() => {
    const ver = () => session && void listar(session.user.id).then((l) =>
      setOps(l.filter((o) => o.objeto === 'crear_orden' && ['pendiente', 'enviando', 'error', 'rechazado', 'dudosa'].includes(o.estado))))
    ver()
    return escuchar(ver)
  }, [session])
  if (!ops.length) return null
  return (
    <div className="aviso pendiente">
      <strong>{ops.length} orden(es) registradas sin Internet, pendientes de sincronizar</strong> (todavía sin número):
      <ul style={{ margin: '6px 0 0' }}>
        {ops.map((o) => (
          <li key={o.id}><Link to={`/ordenes/pendiente-${o.id}`}>{o.descripcion}</Link> · {new Date(o.creado).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' })}
            {['rechazado', 'dudosa'].includes(o.estado) && <span className="chip rojo" style={{ marginLeft: 6 }}>revisar</span>}</li>
        ))}
      </ul>
    </div>
  )
}
