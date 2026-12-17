import type { Cilindro } from '../types'

/** "60 litros + 40 litros" con los cilindros activos */
export default function CilindrosResumen({ cilindros }: { cilindros?: Cilindro[] }) {
  const activos = (cilindros ?? []).filter((c) => c.activo).sort((a, b) => a.posicion - b.posicion)
  if (!activos.length) return <span className="ayuda">—</span>
  return <>{activos.map((c) => c.tamano ?? '¿?').join(' + ')}</>
}
