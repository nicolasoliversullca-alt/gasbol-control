import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { GastoConcepto, GastoGrupo } from '../types'

/** Clasificación de gastos: grupos y conceptos (producto o servicio) */
export function useGastos() {
  const [grupos, setGrupos] = useState<GastoGrupo[]>([])
  const [conceptos, setConceptos] = useState<GastoConcepto[]>([])
  const cargar = useCallback(async () => {
    const [g, c] = await Promise.all([
      supabase.from('gasto_grupos').select('*').order('orden').order('nombre'),
      supabase.from('gasto_conceptos').select('*').order('orden').order('nombre'),
    ])
    setGrupos((g.data as GastoGrupo[]) ?? []); setConceptos((c.data as GastoConcepto[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])
  /** "Grupo · Concepto" para mostrar en listas */
  const etiqueta = (conceptoId: string | null) => {
    const c = conceptos.find((x) => x.id === conceptoId)
    if (!c) return ''
    return `${grupos.find((g) => g.id === c.grupo_id)?.nombre ?? ''} · ${c.nombre}`
  }
  return { grupos, conceptos, etiqueta, recargar: cargar }
}
