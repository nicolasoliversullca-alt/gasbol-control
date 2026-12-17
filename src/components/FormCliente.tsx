import type { Listas } from '../hooks/useCatalogos'
import Opciones from './Opciones'

export interface DatosCliente { nombre: string; whatsapp: string; origen: string; tipo: string; observaciones: string }
export const clienteVacio = (): DatosCliente => ({ nombre: '', whatsapp: '', origen: '', tipo: '', observaciones: '' })
export function clienteParaGuardar(c: DatosCliente) {
  const n = (s: string) => (s.trim() === '' ? null : s.trim())
  return { nombre: c.nombre.trim(), whatsapp: c.whatsapp.trim(), origen: n(c.origen), tipo: n(c.tipo), observaciones: n(c.observaciones) }
}

export default function FormCliente({ c, set, listas, bloqueado = false }: { c: DatosCliente; set: (c: DatosCliente) => void; listas: Listas; bloqueado?: boolean }) {
  const f = (k: keyof DatosCliente) => (e: { target: { value: string } }) => set({ ...c, [k]: e.target.value })
  return (
    <div className="campos">
      <div className="campo"><label>Nombre completo *</label><input value={c.nombre} onChange={f('nombre')} required disabled={bloqueado} /></div>
      <div className="campo"><label>WhatsApp *</label><input value={c.whatsapp} onChange={f('whatsapp')} required inputMode="tel" placeholder="70012345" disabled={bloqueado} /></div>
      <div className="campo"><label>Cómo nos conoció</label>
        <select value={c.origen} onChange={f('origen')} disabled={bloqueado}>
          <Opciones lista={listas.origen} actual={c.origen} />
        </select>
      </div>
      <div className="campo"><label>Tipo de cliente</label>
        <select value={c.tipo} onChange={f('tipo')} disabled={bloqueado}>
          <Opciones lista={listas.tipo_cliente} actual={c.tipo} />
        </select>
      </div>
      <div className="campo ancho"><label>Observaciones del cliente</label><input value={c.observaciones} onChange={f('observaciones')} disabled={bloqueado} /></div>
    </div>
  )
}
