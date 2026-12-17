import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Catalogo, TipoCatalogo } from '../types'

export type Listas = Record<TipoCatalogo, string[]>
const vacias = (): Listas => ({ origen: [], tipo_cliente: [], tipo_kit: [], tamano_cilindro: [] })

/** Listas registradas previamente (solo los valores activos, en su orden) */
export function useCatalogos() {
  const [listas, setListas] = useState<Listas>(vacias())
  const [todos, setTodos] = useState<Catalogo[]>([])

  const cargar = useCallback(async () => {
    const { data } = await supabase.from('catalogos').select('*').order('orden').order('valor')
    const filas = (data as Catalogo[]) ?? []
    setTodos(filas)
    const l = vacias()
    filas.filter((c) => c.activo).forEach((c) => l[c.tipo].push(c.valor))
    setListas(l)
  }, [])

  useEffect(() => { cargar() }, [cargar])
  return { listas, todos, recargar: cargar }
}
