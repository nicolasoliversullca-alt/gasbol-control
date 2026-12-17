import { useEffect, useState } from 'react'
import { useGastos } from '../hooks/useGastos'

/** Elegir grupo y concepto de gasto (solo los activos) */
export default function ElegirGasto({ valor, cambiar }: { valor: string; cambiar: (conceptoId: string) => void }) {
  const { grupos, conceptos } = useGastos()
  const [grupo, setGrupo] = useState('')
  useEffect(() => {
    if (valor && !grupo) setGrupo(conceptos.find((c) => c.id === valor)?.grupo_id ?? '')
  }, [valor, conceptos, grupo])
  const deGrupo = conceptos.filter((c) => c.grupo_id === grupo && c.activo)
  return (
    <>
      <div className="campo"><label>Grupo de gasto *</label>
        <select required value={grupo} onChange={(e) => { setGrupo(e.target.value); cambiar('') }}>
          <option value="">Elegir…</option>
          {grupos.filter((g) => g.activo).map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
        </select>
      </div>
      <div className="campo"><label>Concepto *</label>
        <select required value={valor} onChange={(e) => cambiar(e.target.value)} disabled={!grupo}>
          <option value="">{grupo ? 'Elegir…' : 'Primero elige el grupo'}</option>
          {deGrupo.map((c) => <option key={c.id} value={c.id}>{c.nombre} ({c.tipo})</option>)}
        </select>
      </div>
    </>
  )
}
