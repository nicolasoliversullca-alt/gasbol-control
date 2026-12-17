import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import type { Rol } from '../types'
import Cargando from '../components/Cargando'
import SinAcceso from '../pages/SinAcceso'
import CambioClaveObligatorio from '../components/CambioClaveObligatorio'

/** Exige sesión iniciada. Con `modulo`, solo entra quien tenga permiso de ver ese módulo. */
export default function RutaProtegida({ roles, modulo }: { roles?: Rol[]; modulo?: string }) {
  const { session, perfil, cargando, puede } = useAuth()
  const loc = useLocation()

  if (cargando) return <Cargando />
  if (!session) return <Navigate to="/login" replace state={{ desde: loc.pathname }} />
  if (!perfil || !perfil.activo) return <SinAcceso motivo="inactivo" />
  if (perfil.debe_cambiar_clave) return <CambioClaveObligatorio />
  if (perfil.rol !== 'socio' && !perfil.sucursal_id) return <SinAcceso motivo="sin-sucursal" />
  if (roles && !roles.includes(perfil.rol)) return <SinAcceso motivo="rol" />
  if (modulo && !puede(modulo)) return <SinAcceso motivo="rol" />
  return <Outlet />
}
