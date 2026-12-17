import type { Sucursal } from '../types'
import type { Listas } from '../hooks/useCatalogos'
import Opciones from './Opciones'

export interface DatosVehiculo {
  placa: string
  tipo_kit: string
  fecha_conversion: string
  ult_mantenimiento: string
  sucursal_id: string
  observaciones: string
}

export const vehiculoVacio = (sucursal_id = ''): DatosVehiculo => ({
  placa: '', tipo_kit: '', fecha_conversion: '', ult_mantenimiento: '', sucursal_id, observaciones: '',
})

/** Convierte '' a null para guardar en Supabase */
export function vehiculoParaGuardar(v: DatosVehiculo) {
  const n = (s: string) => (s.trim() === '' ? null : s.trim())
  return {
    placa: v.placa, tipo_kit: n(v.tipo_kit), fecha_conversion: n(v.fecha_conversion),
    ult_mantenimiento: n(v.ult_mantenimiento), sucursal_id: n(v.sucursal_id), observaciones: n(v.observaciones),
  }
}

export default function FormVehiculo({ v, set, sucursales, listas }: {
  v: DatosVehiculo
  set: (v: DatosVehiculo) => void
  sucursales: Sucursal[]
  listas: Listas
}) {
  const c = (k: keyof DatosVehiculo) => (e: { target: { value: string } }) =>
    set({ ...v, [k]: k === 'placa' ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') : e.target.value })
  return (
    <div className="campos">
      <div className="campo"><label>Placa *</label><input value={v.placa} onChange={c('placa')} required placeholder="1234ABC" /></div>
      <div className="campo"><label>Tipo de kit</label>
        <select value={v.tipo_kit} onChange={c('tipo_kit')}><Opciones lista={listas.tipo_kit} actual={v.tipo_kit} /></select>
      </div>
      <div className="campo"><label>Fecha de conversión</label><input type="date" value={v.fecha_conversion} onChange={c('fecha_conversion')} /></div>
      <div className="campo"><label>Último mantenimiento</label><input type="date" value={v.ult_mantenimiento} onChange={c('ult_mantenimiento')} /></div>
      <div className="campo"><label>Sucursal habitual</label>
        <select value={v.sucursal_id} onChange={c('sucursal_id')}>
          <option value="">—</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
        </select>
      </div>
      <div className="campo ancho"><label>Observaciones</label><input value={v.observaciones} onChange={c('observaciones')} /></div>
    </div>
  )
}
