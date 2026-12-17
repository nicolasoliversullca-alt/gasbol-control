import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { EMPRESA_INICIAL, aplicarColores, identidadActual, urlPublica, type ColorCorp, type Empresa } from '../lib/identidad'

interface IdentidadCtx {
  empresa: Empresa
  colores: ColorCorp[]
  recargar: () => Promise<void>
  /** URL del logo: principal, horizontal u oscuro (si falta una versión, usa otra) */
  logo: (v?: 'principal' | 'horizontal' | 'oscuro') => string | null
  fondo: string | null
}
const Ctx = createContext<IdentidadCtx | null>(null)

export function IdentidadProvider({ children }: { children: ReactNode }) {
  const [empresa, setEmpresa] = useState<Empresa>(EMPRESA_INICIAL)
  const [colores, setColores] = useState<ColorCorp[]>([])
  const recargar = useCallback(async () => {
    const [e, c] = await Promise.all([
      supabase.from('empresa').select('*').eq('id', 1).maybeSingle(),
      supabase.from('colores_corporativos').select('*').order('orden').order('nombre'),
    ])
    const emp = { ...EMPRESA_INICIAL, ...((e.data as Empresa) ?? {}) }
    emp.otros = Array.isArray(emp.otros) ? emp.otros : []
    const col = (c.data as ColorCorp[]) ?? []
    setEmpresa(emp); setColores(col)
    identidadActual.empresa = emp; identidadActual.colores = col
    aplicarColores(col)
    document.title = `${emp.nombre} · Control`
  }, [])
  useEffect(() => { aplicarColores([]); recargar() }, [recargar])
  const logo = (v: 'principal' | 'horizontal' | 'oscuro' = 'principal') => {
    const orden = v === 'oscuro' ? [empresa.logo_oscuro] : v === 'horizontal' ? [empresa.logo_horizontal, empresa.logo_principal] : [empresa.logo_principal, empresa.logo_horizontal]
    return urlPublica(orden.find(Boolean) ?? null)
  }
  return <Ctx.Provider value={{ empresa, colores, recargar, logo, fondo: urlPublica(empresa.fondo) }}>{children}</Ctx.Provider>
}

export function useIdentidad(): IdentidadCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useIdentidad fuera de IdentidadProvider')
  return c
}
