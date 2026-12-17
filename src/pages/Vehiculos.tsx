import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { hoyISO, mensajeError, normalizarPlaca, normalizarWhatsapp } from '../lib/formato'
import type { Cliente, Vehiculo } from '../types'
import Modal from '../components/Modal'
import Aviso from '../components/Aviso'
import ChipVence from '../components/ChipVence'
import FormCliente, { clienteParaGuardar, clienteVacio, type DatosCliente } from '../components/FormCliente'
import { useCatalogos, type Listas } from '../hooks/useCatalogos'
import FormCilindros, { cilindroParaGuardar, cilindroTieneDatos, cilindroVacio, type DatosCilindro } from '../components/FormCilindros'
import CilindrosResumen from '../components/CilindrosResumen'
import FormVehiculo, { vehiculoParaGuardar, vehiculoVacio, type DatosVehiculo } from '../components/FormVehiculo'

const SELECT = '*, clientes(*), cilindros(*)'

export default function Vehiculos() {
  const { perfil, sucursales, nombreSucursal, puede } = useAuth()
  const editar = puede('vehiculos', 'editar')
  const [params, setParams] = useSearchParams()
  const filtro = params.get('filtro') // mant | recal
  const [texto, setTexto] = useState(params.get('q') ?? '')
  const [lista, setLista] = useState<Vehiculo[]>([])
  const [cargando, setCargando] = useState(true)
  const [diasAviso, setDiasAviso] = useState(10)
  const [nuevo, setNuevo] = useState(false)
  const { listas } = useCatalogos()
  const nav = useNavigate()

  async function buscar(t: string) {
    setCargando(true)
    const { data: cfg } = await supabase.from('configuracion').select('dias_aviso').eq('id', 1).maybeSingle()
    const nDias = cfg?.dias_aviso ?? 10
    setDiasAviso(nDias)
    const limite = new Date(hoyISO() + 'T00:00:00'); limite.setDate(limite.getDate() + nDias)
    const hasta = limite.toISOString().slice(0, 10)

    let res: Vehiculo[] = []
    const q = t.trim()
    if (filtro === 'mant' || filtro === 'recal') {
      const col = filtro === 'mant' ? 'prox_mantenimiento' : 'prox_recalificacion'
      const { data } = await supabase.from('vehiculos').select(SELECT).eq('anulado', false).lte(col, hasta).order(col).limit(300)
      res = (data as Vehiculo[]) ?? []
    } else if (!q) {
      const { data } = await supabase.from('vehiculos').select(SELECT).order('creado', { ascending: false }).limit(50)
      res = (data as Vehiculo[]) ?? []
    } else {
      const placa = normalizarPlaca(q)
      const soloNumeros = /^[\d\s+-]+$/.test(q)
      const pedidos: PromiseLike<{ data: unknown }>[] = []
      if (placa) pedidos.push(supabase.from('vehiculos').select(SELECT).ilike('placa', `%${placa}%`).limit(100))
      const cq = soloNumeros
        ? supabase.from('clientes').select('id').ilike('whatsapp', `%${normalizarWhatsapp(q).replace(/^591/, '')}%`).limit(100)
        : supabase.from('clientes').select('id').ilike('nombre', `%${q}%`).limit(100)
      const { data: cli } = await cq
      const ids = ((cli as { id: string }[]) ?? []).map((c) => c.id)
      if (ids.length) pedidos.push(supabase.from('vehiculos').select(SELECT).in('cliente_id', ids).limit(200))
      const todos = await Promise.all(pedidos)
      const mapa = new Map<string, Vehiculo>()
      todos.forEach((r) => ((r.data as Vehiculo[]) ?? []).forEach((v) => mapa.set(v.id, v)))
      res = [...mapa.values()].sort((a, b) => a.placa.localeCompare(b.placa))
    }
    setLista(res)
    setCargando(false)
  }

  useEffect(() => { buscar(texto) }, [filtro]) // eslint-disable-line react-hooks/exhaustive-deps

  function enviar(e: FormEvent) {
    e.preventDefault()
    const p = new URLSearchParams()
    if (texto.trim()) p.set('q', texto.trim())
    setParams(p)
    if (!filtro) buscar(texto)
  }

  const titulo = filtro === 'mant' ? 'Mantenimientos por vencer' : filtro === 'recal' ? 'Recalificaciones por vencer' : 'Clientes y vehículos'

  return (
    <>
      <div className="encabezado">
        <div>
          <h1>{titulo}</h1>
          <p>{filtro ? `Vencidos o que vencen en los próximos ${diasAviso} días` : 'Busca por placa, nombre o WhatsApp'}</p>
        </div>
        {editar ? (
          <div className="acciones" style={{ marginTop: 0 }}>
            <Link className="boton sec" to="/vehiculos/importar">Importar Excel</Link>
            <button onClick={() => setNuevo(true)}>+ Nuevo cliente y vehículo</button>
          </div>
        ) : <span className="chip">Solo consulta</span>}
      </div>

      {filtro ? (
        <p><Link to="/vehiculos">← Volver a todos</Link></p>
      ) : (
        <form className="buscador tarjeta" onSubmit={enviar} style={{ padding: 12 }}>
          <input autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Placa, nombre o WhatsApp…" />
          <button>Buscar</button>
        </form>
      )}

      <div className="tabla-env">
        <table>
          <thead>
            <tr><th>Placa</th><th>Cliente</th><th>WhatsApp</th><th>Kit</th><th>Cilindros</th><th>Próx. mantenimiento</th><th>Próx. recalificación<br /><span style={{ fontWeight: 400 }}>(cilindro más próximo)</span></th><th>Sucursal</th></tr>
          </thead>
          <tbody>
            {cargando ? <tr><td colSpan={8} className="vacio">Buscando…</td></tr>
              : lista.length === 0 ? <tr><td colSpan={8} className="vacio">No se encontró nada. {texto && 'Puedes registrarlo con "+ Nuevo cliente y vehículo".'}</td></tr>
              : lista.map((v) => (
                <tr key={v.id} className={'clic' + (v.anulado ? ' anulado' : '')} onClick={() => nav(`/vehiculos/${v.id}`)}>
                  <td><strong>{v.placa}</strong></td>
                  <td>{v.clientes?.nombre}</td>
                  <td>{v.clientes?.whatsapp}</td>
                  <td>{v.tipo_kit ?? '—'}</td>
                  <td><CilindrosResumen cilindros={v.cilindros} /></td>
                  <td><ChipVence f={v.prox_mantenimiento} aviso={diasAviso} /></td>
                  <td><ChipVence f={v.prox_recalificacion} aviso={diasAviso} /></td>
                  <td>{nombreSucursal(v.sucursal_id)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {nuevo && (
        <NuevoClienteVehiculo
          placaInicial={normalizarPlaca(texto)}
          sucursalInicial={perfil?.rol === 'socio' ? '' : perfil?.sucursal_id ?? ''}
          sucursales={sucursales}
          listas={listas}
          onCerrar={() => setNuevo(false)}
          onListo={(id) => nav(`/vehiculos/${id}`)}
        />
      )}
    </>
  )
}

export function NuevoClienteVehiculo({ placaInicial, sucursalInicial, sucursales, listas, onCerrar, onListo }: {
  placaInicial: string; sucursalInicial: string; sucursales: ReturnType<typeof useAuth>['sucursales']; listas: Listas
  onCerrar: () => void; onListo: (vehiculoId: string) => void
}) {
  const [c, setC] = useState<DatosCliente>(clienteVacio())
  const [v, setV] = useState<DatosVehiculo>({ ...vehiculoVacio(sucursalInicial), placa: placaInicial })
  const [cils, setCils] = useState<DatosCilindro[]>([cilindroVacio()])
  const [existente, setExistente] = useState<Cliente | null>(null)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  // Si el WhatsApp ya pertenece a un cliente, se usa ese cliente
  useEffect(() => {
    const wa = normalizarWhatsapp(c.whatsapp)
    if (wa.length < 8) { setExistente(null); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.from('clientes').select('*').eq('whatsapp', wa).eq('anulado', false).maybeSingle()
      setExistente((data as Cliente) ?? null)
    }, 400)
    return () => clearTimeout(t)
  }, [c.whatsapp])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!v.placa) return setError('La placa es obligatoria.')
    setGuardando(true)
    try {
      const { data: ya } = await supabase.from('vehiculos').select('id').eq('placa', v.placa).maybeSingle()
      if (ya) { onListo(ya.id); return }
      let clienteId = existente?.id
      if (!clienteId) {
        const { data, error } = await supabase.from('clientes').insert(clienteParaGuardar(c)).select('id').single()
        if (error) throw error
        clienteId = data.id
      }
      const { data, error } = await supabase.from('vehiculos').insert({ ...vehiculoParaGuardar(v), cliente_id: clienteId }).select('id').single()
      if (error) throw error
      const conDatos = cils.filter(cilindroTieneDatos)
      if (conDatos.length) {
        const { error: e2 } = await supabase.from('cilindros').insert(
          conDatos.map((c, i) => ({ ...cilindroParaGuardar(c), vehiculo_id: data.id, posicion: i + 1 })),
        )
        if (e2) throw e2
      }
      onListo(data.id)
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Modal titulo="Nuevo cliente y vehículo" onCerrar={onCerrar}>
      <form onSubmit={guardar}>
        <Aviso tipo="error">{error}</Aviso>
        <h3>Cliente</h3>
        <FormCliente c={c} set={setC} listas={listas} />
        {existente && <Aviso tipo="info">Este WhatsApp ya es de <strong>{existente.nombre}</strong>. El vehículo se agregará a ese cliente.</Aviso>}
        <h3 style={{ marginTop: 18 }}>Vehículo</h3>
        <FormVehiculo v={v} set={setV} sucursales={sucursales} listas={listas} />
        <h3 style={{ marginTop: 18 }}>Cilindros</h3>
        <FormCilindros lista={cils} set={setCils} listas={listas} />
        <div className="acciones">
          <button disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
          <button type="button" className="sec" onClick={onCerrar}>Cancelar</button>
        </div>
      </form>
    </Modal>
  )
}
