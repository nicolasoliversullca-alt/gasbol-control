import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { useCatalogos } from '../hooks/useCatalogos'
import { normalizarPlaca, normalizarWhatsapp } from '../lib/formato'
import type { Vehiculo } from '../types'
import CilindrosResumen from './CilindrosResumen'
import { NuevoClienteVehiculo } from '../pages/Vehiculos'

const SELECT = '*, clientes(*), cilindros(*)'

/** Buscar un cliente antiguo (placa, nombre o WhatsApp) o crear uno nuevo con su vehículo */
export default function BuscarVehiculo({ onElegir }: { onElegir: (v: Vehiculo) => void }) {
  const { perfil, sucursales, puede } = useAuth()
  const { listas } = useCatalogos()
  const [texto, setTexto] = useState('')
  const [res, setRes] = useState<Vehiculo[] | null>(null)
  const [nuevo, setNuevo] = useState(false)
  const [buscando, setBuscando] = useState(false)

  async function buscar(e: FormEvent) {
    e.preventDefault()
    const q = texto.trim()
    if (!q) return
    setBuscando(true)
    const mapa = new Map<string, Vehiculo>()
    const placa = normalizarPlaca(q)
    if (placa) {
      const { data } = await supabase.from('vehiculos').select(SELECT).ilike('placa', `%${placa}%`).eq('anulado', false).limit(30)
      ;((data as Vehiculo[]) ?? []).forEach((v) => mapa.set(v.id, v))
    }
    const cq = /^[\d\s+-]+$/.test(q)
      ? supabase.from('clientes').select('id').ilike('whatsapp', `%${normalizarWhatsapp(q).replace(/^591/, '')}%`).eq('anulado', false).limit(30)
      : supabase.from('clientes').select('id').ilike('nombre', `%${q}%`).eq('anulado', false).limit(30)
    const { data: cli } = await cq
    const ids = ((cli as { id: string }[]) ?? []).map((c) => c.id)
    if (ids.length) {
      const { data } = await supabase.from('vehiculos').select(SELECT).in('cliente_id', ids).eq('anulado', false).limit(60)
      ;((data as Vehiculo[]) ?? []).forEach((v) => mapa.set(v.id, v))
    }
    const lista = [...mapa.values()]
    setBuscando(false)
    if (lista.length === 1 && placa.length >= 5 && lista[0].placa === placa) { onElegir(lista[0]); return }
    setRes(lista)
  }

  async function creado(id: string) {
    setNuevo(false)
    const { data } = await supabase.from('vehiculos').select(SELECT).eq('id', id).maybeSingle()
    if (data) onElegir(data as Vehiculo)
  }

  return (
    <>
      <form className="buscador" onSubmit={buscar}>
        <input autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Placa, nombre o WhatsApp del cliente…" style={{ textTransform: 'none' }} />
        <button disabled={buscando}>Buscar</button>
        {puede('vehiculos', 'editar') && <button type="button" className="sec" style={{ whiteSpace: 'nowrap' }} onClick={() => setNuevo(true)}>+ Nuevo cliente</button>}
      </form>
      {res && res.length === 0 && <p>No se encontró. {puede('vehiculos', 'editar') ? 'Usa "+ Nuevo cliente" para registrarlo.' : ''}</p>}
      {res && res.length > 0 && (
        <div className="tabla-env" style={{ marginTop: 8 }}><table>
          <thead><tr><th>Placa</th><th>Cliente</th><th>WhatsApp</th><th>Kit</th><th>Cilindros</th></tr></thead>
          <tbody>{res.map((v) => (
            <tr key={v.id} className="clic" onClick={() => onElegir(v)}>
              <td><strong>{v.placa}</strong></td><td>{v.clientes?.nombre}</td><td>{v.clientes?.whatsapp}</td><td>{v.tipo_kit ?? '—'}</td><td><CilindrosResumen cilindros={v.cilindros} /></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {nuevo && (
        <NuevoClienteVehiculo
          placaInicial={normalizarPlaca(texto).length >= 5 ? normalizarPlaca(texto) : ''}
          sucursalInicial={perfil?.rol === 'socio' ? '' : perfil?.sucursal_id ?? ''}
          sucursales={sucursales} listas={listas}
          onCerrar={() => setNuevo(false)} onListo={creado} />
      )}
    </>
  )
}
