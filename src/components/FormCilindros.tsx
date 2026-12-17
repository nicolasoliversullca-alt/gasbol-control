import type { Listas } from '../hooks/useCatalogos'
import Opciones from './Opciones'

export interface DatosCilindro { tamano: string; nro_serie: string; ult_recalificacion: string }
export const cilindroVacio = (): DatosCilindro => ({ tamano: '', nro_serie: '', ult_recalificacion: '' })
export const cilindroTieneDatos = (c: DatosCilindro) => !!(c.tamano || c.nro_serie.trim() || c.ult_recalificacion)
export function cilindroParaGuardar(c: DatosCilindro) {
  return { tamano: c.tamano || null, nro_serie: c.nro_serie.trim() || null, ult_recalificacion: c.ult_recalificacion || null }
}

/** Un cilindro (para editar uno solo) */
export function CamposCilindro({ c, set, listas }: { c: DatosCilindro; set: (c: DatosCilindro) => void; listas: Listas }) {
  return (
    <div className="campos">
      <div className="campo"><label>Tamaño</label>
        <select value={c.tamano} onChange={(e) => set({ ...c, tamano: e.target.value })}><Opciones lista={listas.tamano_cilindro} actual={c.tamano} /></select>
      </div>
      <div className="campo"><label>N° de cilindro</label><input value={c.nro_serie} onChange={(e) => set({ ...c, nro_serie: e.target.value })} /></div>
      <div className="campo"><label>Última recalificación</label><input type="date" value={c.ult_recalificacion} onChange={(e) => set({ ...c, ult_recalificacion: e.target.value })} /></div>
    </div>
  )
}

/** Lista de cilindros para el alta de un vehículo (uno o varios) */
export default function FormCilindros({ lista, set, listas }: { lista: DatosCilindro[]; set: (l: DatosCilindro[]) => void; listas: Listas }) {
  const cambiar = (i: number, c: DatosCilindro) => set(lista.map((x, j) => (j === i ? c : x)))
  return (
    <div>
      {lista.map((c, i) => (
        <div key={i} className="tarjeta" style={{ padding: 12, marginBottom: 10, background: '#fcfcfc' }}>
          <div className="encabezado" style={{ marginBottom: 6 }}>
            <strong>Cilindro {i + 1}</strong>
            {lista.length > 1 && <button type="button" className="sec chico" onClick={() => set(lista.filter((_, j) => j !== i))}>Quitar</button>}
          </div>
          <CamposCilindro c={c} set={(x) => cambiar(i, x)} listas={listas} />
        </div>
      ))}
      <button type="button" className="sec chico" onClick={() => set([...lista, cilindroVacio()])}>+ Agregar otro cilindro</button>
      <p className="ayuda">
        Cada cilindro tiene su propia recalificación. Si el tanque ya fue recalificado (también en clientes nuevos), pon esa fecha;
        si no, la próxima se cuenta desde la fecha de conversión.
      </p>
    </div>
  )
}
