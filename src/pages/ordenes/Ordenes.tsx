import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { bs, fechaHora, normalizarPlaca } from '../../lib/formato'
import { nombreCliente, saldoCliente } from '../../lib/estados'
import type { Orden } from '../../types'
import ChipEstado from '../../components/ChipEstado'
import SelectorSucursal, { useSucursalTrabajo } from '../../components/SelectorSucursal'
import MisTrabajos from './MisTrabajos'
import OrdenesPendientes from '../../components/OrdenesPendientes'

const SELECT = '*, vehiculos(placa, tipo_kit), clientes(nombre, whatsapp), servicios(nombre, actualiza)'
type Filtro = 'activas' | 'por_cobrar' | 'entregadas' | 'anuladas'

export default function Ordenes() {
  const { perfil, puede } = useAuth()
  if (perfil?.rol === 'tecnico' || perfil?.rol === 'ayudante') return <MisTrabajos />
  return <OrdenesOficina editar={puede('ordenes', 'editar')} />
}

function OrdenesOficina({ editar }: { editar: boolean }) {
  const [sucursal, setSucursal] = useSucursalTrabajo()
  const [filtro, setFiltro] = useState<Filtro>('activas')
  const [texto, setTexto] = useState('')
  const [lista, setLista] = useState<Orden[]>([])
  const [tecnicos, setTecnicos] = useState<Record<string, string>>({})
  const [cargando, setCargando] = useState(true)
  const nav = useNavigate()

  const cargar = useCallback(async () => {
    if (!sucursal) return
    setCargando(true)
    let q = supabase.from('ordenes').select(SELECT).eq('sucursal_id', sucursal).order('numero', { ascending: false }).limit(200)
    if (filtro === 'activas') q = q.eq('anulado', false).neq('estado', 'entregado')
    if (filtro === 'por_cobrar') q = q.eq('anulado', false).in('estado', ['terminado', 'enviado_programa'])
    if (filtro === 'entregadas') q = q.eq('anulado', false).eq('estado', 'entregado')
    if (filtro === 'anuladas') q = q.eq('anulado', true)
    const t = texto.trim()
    if (/^\d+$/.test(t) && t.length < 6) q = q.eq('numero', Number(t))
    const { data } = await q
    let res = (data as Orden[]) ?? []
    if (t && !(/^\d+$/.test(t) && t.length < 6)) {
      const pl = normalizarPlaca(t)
      res = res.filter((o) => (o.vehiculos?.placa ?? '').includes(pl) || nombreCliente(o).toLowerCase().includes(t.toLowerCase()))
    }
    setLista(res)
    const { data: us } = await supabase.from('profiles').select('id, nombre')
    setTecnicos(Object.fromEntries((us ?? []).map((u) => [u.id, u.nombre ?? ''])))
    setCargando(false)
  }, [sucursal, filtro, texto])

  useEffect(() => { cargar() }, [sucursal, filtro]) // eslint-disable-line react-hooks/exhaustive-deps

  const FILTROS: [Filtro, string][] = [['activas', 'En curso'], ['por_cobrar', 'Terminadas sin cobrar'], ['entregadas', 'Entregadas'], ['anuladas', 'Anuladas']]

  return (
    <>
      <div className="encabezado">
        <div><h1>Órdenes de trabajo</h1><p>Sucursal <SelectorSucursal valor={sucursal} cambiar={setSucursal} /></p></div>
        {editar && (
          <div className="acciones" style={{ marginTop: 0 }}>
            <Link className="boton" to="/ordenes/nueva">+ Nueva orden</Link>
          </div>
        )}
      </div>
      <OrdenesPendientes />
      <div className="pestanas">
        {FILTROS.map(([f, t]) => <button key={f} className={filtro === f ? 'activa' : ''} onClick={() => setFiltro(f)}>{t}</button>)}
      </div>
      <form className="buscador tarjeta" style={{ padding: 12 }} onSubmit={(e) => { e.preventDefault(); cargar() }}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="N° de orden, placa o cliente…" />
        <button>Buscar</button>
      </form>
      <div className="tabla-env">
        <table>
          <thead><tr><th>N°</th><th>Recibido</th><th>Placa / cliente</th><th>Servicio</th><th>Técnico</th><th>Estado</th><th className="num">Precio</th><th className="num">Saldo cliente</th></tr></thead>
          <tbody>
            {cargando ? <tr><td colSpan={8} className="vacio">Cargando…</td></tr>
              : lista.length === 0 ? <tr><td colSpan={8} className="vacio">No hay órdenes en esta vista.</td></tr>
              : lista.map((o) => {
                const saldo = saldoCliente(o)
                return (
                  <tr key={o.id} className={'clic' + (o.anulado ? ' anulado' : '')} onClick={() => nav(`/ordenes/${o.id}`)}>
                    <td><strong>{o.numero}</strong></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(o.fecha_recibido)}</td>
                    <td>{o.tipo === 'venta' ? <span className="chip">Venta</span> : <strong>{o.vehiculos?.placa}</strong>} {nombreCliente(o)}</td>
                    <td>{o.servicios_texto ?? (o.tipo === 'venta' ? 'Venta de productos' : '—')} {o.es_programa && <span className="chip amarillo">Programa</span>}</td>
                    <td>{o.tecnico_id ? tecnicos[o.tecnico_id] : '—'}</td>
                    <td><ChipEstado estado={o.estado} anulado={o.anulado} /></td>
                    <td className="num">{bs(o.precio)}</td>
                    <td className="num">{saldo > 0 ? <strong style={{ color: 'var(--rojo)' }}>{bs(saldo)}</strong> : <span className="ayuda">—</span>}</td>
                  </tr>
                )
              })}
          </tbody>
        </table>
      </div>
    </>
  )
}
