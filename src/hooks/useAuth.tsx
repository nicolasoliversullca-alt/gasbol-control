import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { Perfil, Sucursal } from '../types'
import { puede as puedeP } from '../lib/permisos'
import { olvidarUsuario } from '../lib/offline/cache'
import { calentar } from '../lib/offline/calentar'
import { iniciarSincronizacion } from '../lib/offline/sync'

interface AuthCtx {
  session: Session | null
  perfil: Perfil | null
  sucursales: Sucursal[]
  cargando: boolean
  esSocio: boolean
  esOficina: boolean
  puede: (modulo: string, nivel?: 'ver' | 'editar') => boolean
  nombreSucursal: (id: string | null | undefined) => string
  recargar: () => Promise<void>
  salir: () => Promise<void>
}

const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [sucursales, setSucursales] = useState<Sucursal[]>([])
  const [cargando, setCargando] = useState(true)

  const cargarPerfil = useCallback(async (s: Session | null) => {
    if (!s) {
      setPerfil(null)
      setSucursales([])
      return
    }
    const { data } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle()
    setPerfil((data as Perfil) ?? null)
    const { data: suc } = await supabase.from('sucursales').select('*').order('nombre')
    setSucursales((suc as Sucursal[]) ?? [])
    if (data) {
      iniciarSincronizacion()
      setTimeout(() => void calentar(s.user.id), 2500)
    }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      await cargarPerfil(data.session)
      setCargando(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((evento, s) => {
      if (evento === 'TOKEN_REFRESHED') return
      setSession(s)
      // se difiere para no bloquear el cliente de Supabase
      setTimeout(() => {
        cargarPerfil(s).finally(() => setCargando(false))
      }, 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [cargarPerfil])

  const recargar = useCallback(() => cargarPerfil(session), [cargarPerfil, session])

  const salir = useCallback(async () => {
    // lo guardado para leer sin Internet se borra del equipo (la cola de pendientes NO)
    if (session?.user.id) await olvidarUsuario(session.user.id).catch(() => {})
    const { error } = await supabase.auth.signOut(navigator.onLine === false ? { scope: 'local' } : undefined)
    if (error) await supabase.auth.signOut({ scope: 'local' }) // sin Internet: se cierra en este equipo
    setPerfil(null)
    setSession(null)
  }, [session])

  const activo = !!perfil?.activo
  const esSocio = activo && perfil?.rol === 'socio'
  const esOficina = activo && (perfil?.rol === 'socio' || perfil?.rol === 'secretaria')
  const puede = (modulo: string, nivel: 'ver' | 'editar' = 'ver') => puedeP(perfil, modulo, nivel)
  const nombreSucursal = (id: string | null | undefined) =>
    sucursales.find((s) => s.id === id)?.nombre ?? '—'

  return (
    <Ctx.Provider value={{ session, perfil, sucursales, cargando, esSocio, esOficina, puede, nombreSucursal, recargar, salir }}>
      {children}
    </Ctx.Provider>
  )
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth fuera de AuthProvider')
  return c
}
