import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useCatalogos } from '../hooks/useCatalogos'
import { mensajeError, normalizarWhatsapp } from '../lib/formato'
import type { Cliente } from '../types'
import FormCliente, { clienteParaGuardar, clienteVacio, type DatosCliente } from './FormCliente'
import Aviso from './Aviso'

/** Datos del cliente en una línea: nombre, WhatsApp, cómo nos conoció y tipo */
export function FichaCliente({ c, onCambiar }: { c: Cliente; onCambiar?: () => void }) {
  return (
    <div className="encabezado" style={{ marginBottom: 0 }}>
      <div>
        <strong style={{ fontSize: '1.15rem' }}>{c.nombre}</strong> · {c.whatsapp}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <span className="chip">Nos conoció: {c.origen ?? 'sin dato'}</span>
          <span className="chip">Tipo: {c.tipo ?? 'sin dato'}</span>
        </div>
        {c.observaciones && <div className="ayuda" style={{ marginTop: 4 }}>{c.observaciones}</div>}
      </div>
      {onCambiar && <button type="button" className="sec chico" onClick={onCambiar}>Cambiar</button>}
    </div>
  )
}

/** Buscar un cliente ya registrado (nombre o WhatsApp) o registrar uno nuevo, sin vehículo */
export default function BuscarCliente({ onElegir, onNuevo }: { onElegir: (c: Cliente) => void; onNuevo?: (activo: boolean) => void }) {
  const { listas } = useCatalogos()
  const [texto, setTexto] = useState('')
  const [res, setRes] = useState<Cliente[] | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [nuevo, setNuevoEstado] = useState(false)
  const setNuevo = (b: boolean) => { setNuevoEstado(b); onNuevo?.(b) }
  const [c, setC] = useState<DatosCliente>(clienteVacio())
  const [existente, setExistente] = useState<Cliente | null>(null)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  async function buscar(e: FormEvent) {
    e.preventDefault()
    const q = texto.trim()
    if (!q) return
    setBuscando(true)
    const porNumero = /^[\d\s+-]+$/.test(q)
    const { data } = porNumero
      ? await supabase.from('clientes').select('*').ilike('whatsapp', `%${normalizarWhatsapp(q).replace(/^591/, '')}%`).eq('anulado', false).order('nombre').limit(30)
      : await supabase.from('clientes').select('*').ilike('nombre', `%${q}%`).eq('anulado', false).order('nombre').limit(30)
    setRes((data as Cliente[]) ?? [])
    setBuscando(false)
  }

  // Si el WhatsApp del cliente nuevo ya está registrado, se avisa para usar ese cliente
  useEffect(() => {
    if (!nuevo) return
    const wa = normalizarWhatsapp(c.whatsapp)
    if (wa.length < 8) { setExistente(null); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.from('clientes').select('*').eq('whatsapp', wa).eq('anulado', false).maybeSingle()
      setExistente((data as Cliente) ?? null)
    }, 400)
    return () => clearTimeout(t)
  }, [c.whatsapp, nuevo])

  async function guardarNuevo(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    setError('')
    if (existente) return onElegir(existente)
    if (!c.nombre.trim() || normalizarWhatsapp(c.whatsapp).length < 8) return setError('Escribe el nombre y un WhatsApp válido.')
    setGuardando(true)
    const { data, error } = await supabase.from('clientes').insert(clienteParaGuardar(c)).select('*').single()
    setGuardando(false)
    if (error) return setError(mensajeError(error))
    onElegir(data as Cliente)
  }

  if (nuevo) return (
    <form onSubmit={guardarNuevo}>
      <Aviso tipo="error">{error}</Aviso>
      <FormCliente c={c} set={setC} listas={listas} />
      {existente && (
        <Aviso tipo="info">Ese WhatsApp ya es de <strong>{existente.nombre}</strong>. Al continuar se usa ese cliente, sin duplicarlo.</Aviso>
      )}
      <div className="acciones">
        <button disabled={guardando}>{guardando ? 'Guardando…' : existente ? 'Usar ese cliente' : 'Guardar cliente'}</button>
        <button type="button" className="sec" onClick={() => { setNuevo(false); setError('') }}>Volver a buscar</button>
      </div>
    </form>
  )

  return (
    <>
      <form className="buscador" onSubmit={buscar}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre o WhatsApp del cliente…" style={{ textTransform: 'none' }} />
        <button disabled={buscando}>{buscando ? 'Buscando…' : 'Buscar'}</button>
        <button type="button" className="sec" style={{ whiteSpace: 'nowrap' }} onClick={() => { setC({ ...clienteVacio(), nombre: /^[\d\s+-]+$/.test(texto) ? '' : texto.trim(), whatsapp: /^[\d\s+-]+$/.test(texto) ? texto.trim() : '' }); setNuevo(true) }}>+ Nuevo cliente</button>
      </form>
      {res && (res.length ? (
        <div className="tabla-env" style={{ marginTop: 8 }}><table>
          <thead><tr><th>Nombre</th><th>WhatsApp</th><th>Cómo nos conoció</th><th>Tipo de cliente</th><th></th></tr></thead>
          <tbody>{res.map((x) => (
            <tr key={x.id} className="clic" onClick={() => onElegir(x)}>
              <td><strong>{x.nombre}</strong></td><td>{x.whatsapp}</td><td>{x.origen ?? '—'}</td><td>{x.tipo ?? '—'}</td>
              <td><button type="button" className="sec chico">Elegir</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <p className="ayuda">No se encontró ningún cliente. Puedes registrarlo con "+ Nuevo cliente".</p>)}
    </>
  )
}
