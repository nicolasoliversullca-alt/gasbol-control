import { createClient } from '@supabase/supabase-js'
import { crearFetchOffline } from './offline/fetchOffline'

// 1.º las dos variables de Netlify; 2.º si no están, el archivo config.js (carpeta ya armada)
const cfg = (typeof window !== 'undefined' ? (window as unknown as { GASBOL_CONFIG?: { SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string } }).GASBOL_CONFIG : undefined) ?? {}
const url = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) || cfg.SUPABASE_URL || '').trim() || undefined
const key = ((import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || cfg.SUPABASE_ANON_KEY || '').trim() || undefined

export const faltaConfiguracion = !url || !key
const base = url ?? 'https://falta-configurar.supabase.co'

// Cliente normal: guarda la sesión del usuario que inició sesión.
// Todas sus llamadas pasan por el modo "sin Internet" (lecturas guardadas + cola).
export const supabase = createClient(base, key ?? 'falta-configurar', {
  global: { fetch: typeof window !== 'undefined' && 'indexedDB' in window ? crearFetchOffline(base) : undefined },
})

// Segundo cliente, SOLO para que el socio cree usuarios nuevos (siempre con Internet).
// No guarda sesión: así el signUp no reemplaza la sesión del socio.
export const supabaseCrearUsuarios = createClient(base, key ?? 'falta-configurar', {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    storageKey: 'gasbol-crear-usuarios',
  },
})

// Solo en compilaciones de prueba (no en Netlify): permite a las pruebas automáticas usar el mismo cliente
if (import.meta.env.VITE_PRUEBAS === '1' && typeof window !== 'undefined') {
  ;(window as unknown as { __gasbol_supabase: typeof supabase }).__gasbol_supabase = supabase
}
