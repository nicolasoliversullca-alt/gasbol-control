import { abreOrdenes } from '../lib/permisos'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { bs, hoyISO } from '../lib/formato'
import MisTrabajos from './ordenes/MisTrabajos'
import Semaforo from '../components/Semaforo'
import type { Alerta, Flujo, PuntoEquilibrio, ResumenPrograma } from '../types'
import { BarraMeta, type Avance } from './metas/Metas'

interface Datos { porAvisar: number; enCurso: number; sinCobrar: number; cierresPend: number; clientes: number; vehiculos: number; mant: number; recal: number; stockBajo: number; sinPrecio: number; usuariosSinSucursal: number }

function sumarDias(n: number) {
  const d = new Date(hoyISO() + 'T00:00:00')
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

export default function Inicio() {
  const { perfil, esSocio, puede, nombreSucursal, sucursales } = useAuth()
  const verVeh = puede('vehiculos')
  const verInv = puede('inventario')
  const verOrd = puede('ordenes') && perfil?.rol !== 'tecnico' && perfil?.rol !== 'ayudante'
  const verCaja = puede('caja')
  const verAvisos = puede('seguimiento')
  const conIndicadores = verVeh || verInv || verOrd || verCaja || verAvisos
  const [puntos, setPuntos] = useState<PuntoEquilibrio[] | null>(null)
  const [conteo, setConteo] = useState<string[]>([])
  const [alertas, setAlertas] = useState<Alerta[]>([])
  const [metas, setMetas] = useState<Avance[]>([])
  useEffect(() => {
    if (puede('alertas')) supabase.rpc('mis_alertas').then(({ data }) => setAlertas((data as Alerta[]) ?? []))
    if (puede('metas') || esSocio) supabase.rpc('avance_metas', { p_mes: null }).then(({ data }) => setMetas(((data as Avance[]) ?? []).filter((a) => Number(a.meta_ventas) > 0)))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [dinero, setDinero] = useState<{ prog: ResumenPrograma | null; porAprobar: number; pagosPorAprobar: number; minimo: number | null; fondo: number; semana: number | null } | null>(null)
  const [d, setD] = useState<Datos | null>(null)
  const [dias, setDias] = useState(10)

  useEffect(() => {
    if (!conIndicadores) return
    ;(async () => {
      const { data: cfg } = await supabase.from('configuracion').select('dias_aviso').eq('id', 1).maybeSingle()
      const nDias = cfg?.dias_aviso ?? 10
      setDias(nDias)
      const hasta = sumarDias(nDias)
      const cuenta = (q: PromiseLike<{ count: number | null }>) => Promise.resolve(q).then((r) => r.count ?? 0)
      const [clientes, vehiculos, mant, recal, sinPrecio] = await Promise.all([
        cuenta(supabase.from('clientes').select('id', { count: 'exact', head: true }).eq('anulado', false)),
        cuenta(supabase.from('vehiculos').select('id', { count: 'exact', head: true }).eq('anulado', false)),
        cuenta(supabase.from('vehiculos').select('id', { count: 'exact', head: true }).eq('anulado', false).lte('prox_mantenimiento', hasta)),
        cuenta(supabase.from('vehiculos').select('id', { count: 'exact', head: true }).eq('anulado', false).lte('prox_recalificacion', hasta)),
        cuenta(supabase.from('servicios').select('id', { count: 'exact', head: true }).eq('activo', true).eq('precio_base', 0)),
      ])
      const { data: st } = await supabase.from('stock').select('cantidad, minimo')
      const stockBajo = (st ?? []).filter((s) => Number(s.minimo) > 0 && Number(s.cantidad) < Number(s.minimo)).length
      let usuariosSinSucursal = 0
      if (esSocio) {
        const { data: us } = await supabase.from('profiles').select('rol, sucursal_id, activo')
        usuariosSinSucursal = (us ?? []).filter((u) => u.activo && u.rol !== 'socio' && !u.sucursal_id).length
      }
      const cnt = async (estados: string[]) => {
        let q = supabase.from('ordenes').select('id', { count: 'exact', head: true }).eq('anulado', false).in('estado', estados)
        if (!esSocio && perfil?.sucursal_id) q = q.eq('sucursal_id', perfil.sucursal_id)
        return (await q).count ?? 0
      }
      const [enCurso, sinCobrar] = verOrd || verCaja ? await Promise.all([cnt(['recibido', 'en_trabajo']), cnt(['terminado'])]) : [0, 0]
      const porAvisar = verAvisos ? ((await supabase.rpc('por_avisar', { p_sucursal: null })).data?.length ?? 0) : 0
      const cierresPend = esSocio ? ((await supabase.from('cierres_caja').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente_socio')).count ?? 0) : 0
      setD({ porAvisar, enCurso, sinCobrar, cierresPend, clientes, vehiculos, mant, recal, stockBajo, sinPrecio, usuariosSinSucursal })
    })()
  }, [conIndicadores, esSocio]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!esSocio || !sucursales.length) return
    Promise.all(sucursales.map((s) => supabase.rpc('punto_equilibrio', { p_sucursal: s.id })))
      .then((r) => setPuntos(r.map((x) => x.data as PuntoEquilibrio).filter(Boolean)))
  }, [esSocio, sucursales])

  useEffect(() => {
    if (!esSocio) return
    supabase.rpc('conteos_del_mes', { p_mes: null }).then(({ data }) =>
      setConteo(((data as { sucursal: string; estado: string; asignado_a: string }[]) ?? []).filter((c) => c.asignado_a === perfil?.id && c.estado !== 'cerrado').map((c) => c.sucursal)))
    Promise.all([supabase.rpc('resumen_programa', { p_sucursal: null }), supabase.from('compras').select('id', { count: 'exact', head: true }).eq('estado', 'por_aprobar'), supabase.rpc('flujo_caja', { p_semanas: 4 }),
      supabase.from('pagos_solicitudes').select('id', { count: 'exact', head: true }).eq('estado', 'por_aprobar')])
      .then(([a, b, c, d]) => {
        const f = c.data as Flujo | null
        let saldo = Number(f?.saldo_inicial ?? 0); let minimo: number | null = null; let semana: number | null = null
        f?.semanas.forEach((s) => { saldo += Number(s.programa) + Number(f.clientes_semana) - Number(s.gastos_fijos) - Number(s.compras); if (minimo === null || saldo < minimo) { minimo = saldo; semana = s.n } })
        setDinero({ prog: (a.data as ResumenPrograma) ?? null, porAprobar: b.count ?? 0, pagosPorAprobar: d.error ? 0 : d.count ?? 0, minimo, fondo: Number(f?.fondo_minimo ?? 0), semana })
      })
  }, [esSocio])

  if (!perfil) return null
  const saludo = new Date().getHours() < 12 ? 'Buenos días' : new Date().getHours() < 19 ? 'Buenas tardes' : 'Buenas noches'

  if (!conIndicadores) {
    return (
      <>
        <div className="encabezado"><div><h1>{saludo}, {perfil.nombre}</h1><p>Sucursal {nombreSucursal(perfil.sucursal_id)}</p></div></div>
        {(perfil.rol === 'tecnico' || perfil.rol === 'ayudante') && puede('ordenes') ? <MisTrabajos compacto />
          : <div className="tarjeta" style={{ maxWidth: 560 }}><p>Usa el menú para entrar a tus módulos.</p></div>}
      </>
    )
  }

  return (
    <>
      <div className="encabezado">
        <div>
          <h1>{saludo}, {perfil.nombre}</h1>
          <p>{esSocio ? 'Vista de socio · ambas sucursales' : `Sucursal ${nombreSucursal(perfil.sucursal_id)}`}</p>
        </div>
        <div className="acciones" style={{ marginTop: 0 }}>
          {puede('ordenes', 'editar') && abreOrdenes(perfil) && <Link className="boton" to="/ordenes/nueva">+ Nueva orden</Link>}
          {verVeh && <Link className="boton sec" to="/vehiculos">Buscar placa</Link>}
        </div>
      </div>

      {alertas.length > 0 && (
        <Link to="/alertas" className="tarjeta" style={{ display: 'block', textDecoration: 'none', color: 'inherit', borderLeft: `5px solid ${alertas.some((x) => x.nivel === 'alta') ? 'var(--rojo)' : '#f0a500'}` }}>
          <strong>Tienes {alertas.length} alerta(s)</strong>
          <div className="ayuda">{alertas.slice(0, 3).map((x) => x.titulo + (x.sucursal ? ` (${x.sucursal})` : '')).join(' · ')}{alertas.length > 3 ? ' · …' : ''} → ver alertas</div>
        </Link>
      )}

      {metas.length > 0 && (
        <div className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Ventas del mes frente a la meta</h2><Link to="/metas">Ver metas →</Link></div>
          <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
            {metas.map((m) => <div key={m.sucursal_id}><div className="ayuda" style={{ fontWeight: 700 }}>{m.sucursal}</div><BarraMeta titulo="Ventas" real={Number(m.ventas)} meta={Number(m.meta_ventas)} a={m} dinero /></div>)}
          </div>
        </div>
      )}

      {esSocio && dinero && (
        <div className="grilla" style={{ marginBottom: 16 }}>
          <Link to="/flujo" className="indicador" style={{ textDecoration: 'none', color: 'inherit', border: dinero.minimo !== null && dinero.minimo < dinero.fondo ? '2px solid var(--rojo)' : undefined }}>
            <div className="etq">Saldo más bajo en 4 semanas</div><div className="valor" style={{ color: dinero.minimo !== null && dinero.minimo < dinero.fondo ? 'var(--rojo)' : 'var(--verde)' }}>{dinero.minimo === null ? '—' : bs(dinero.minimo)}</div>
            <div className="ayuda">{dinero.minimo !== null && dinero.minimo < dinero.fondo ? `Semana corta: semana ${dinero.semana}` : 'Sobre el fondo mínimo'}</div></Link>
          <Link to="/programa" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
            <div className="etq">Por cobrar al programa</div><div className="valor">{bs(dinero.prog?.por_cobrar ?? 0)}</div>
            <div className="ayuda" style={{ color: dinero.prog?.mas_30 ? 'var(--rojo)' : undefined }}>{dinero.prog?.ordenes ?? 0} orden(es) · {dinero.prog?.dias_promedio ?? 0} días promedio{dinero.prog?.mas_30 ? ` · ${dinero.prog.mas_30} con +30 días` : ''}</div></Link>
          <Link to="/compras" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
            <div className="etq">Compras y pagos por aprobar</div><div className="valor" style={{ color: dinero.porAprobar + dinero.pagosPorAprobar ? 'var(--rojo)' : undefined }}>{dinero.porAprobar + dinero.pagosPorAprobar}</div>
            <div className="ayuda">{dinero.porAprobar} compra(s) · {dinero.pagosPorAprobar} pago(s)</div></Link>
          {conteo.length > 0 && <Link to="/inventario?p=conteo" className="indicador" style={{ textDecoration: 'none', color: 'inherit', border: '2px solid var(--rojo)' }}>
            <div className="etq">Conteo de inventario del mes</div><div className="valor" style={{ fontSize: '1.2rem', color: 'var(--rojo)' }}>Te toca contar</div><div className="ayuda">{conteo.join(', ')}</div></Link>}
        </div>
      )}

      {esSocio && (
        <div style={{ marginBottom: 16 }}>
          <div className="encabezado" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>¿Hoy cubrimos los gastos?</h2><Link to="/costos">Ver costos y ganancia →</Link></div>
          {!puntos ? <div className="cargando">Calculando…</div> : (
            <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(340px,1fr))' }}>
              {puntos.map((p) => <Semaforo key={p.sucursal_id} d={p} enlace />)}
            </div>
          )}
        </div>
      )}

      {!d ? <div className="cargando">Cargando…</div> : (
        <>
          <div className="grilla" style={{ marginBottom: 16 }}>
            {verAvisos && <Link to="/seguimiento" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="etq">Clientes por avisar hoy</div><div className="valor" style={{ color: d.porAvisar ? 'var(--rojo)' : undefined }}>{d.porAvisar}</div>
            </Link>}
            {(verOrd || verCaja) && <>
              <Link to="/ordenes" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div className="etq">Órdenes en el taller</div><div className="valor">{d.enCurso}</div>
              </Link>
              <Link to="/ordenes" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div className="etq">Terminadas sin cobrar</div><div className="valor" style={{ color: d.sinCobrar ? 'var(--rojo)' : undefined }}>{d.sinCobrar}</div>
              </Link>
            </>}
            {esSocio && <Link to="/caja" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="etq">Cierres de caja esperando tu firma</div><div className="valor" style={{ color: d.cierresPend ? 'var(--rojo)' : undefined }}>{d.cierresPend}</div>
            </Link>}
            {verVeh && <>
            <Link to="/vehiculos" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="etq">Clientes registrados</div><div className="valor">{d.clientes}</div>
            </Link>
            <Link to="/vehiculos" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="etq">Vehículos registrados</div><div className="valor">{d.vehiculos}</div>
            </Link>
            <Link to="/vehiculos?filtro=mant" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="etq">Mantenimientos por vencer ({dias} días) o vencidos</div><div className="valor" style={{ color: d.mant ? 'var(--rojo)' : undefined }}>{d.mant}</div>
            </Link>
            <Link to="/vehiculos?filtro=recal" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="etq">Recalificaciones por vencer ({dias} días) o vencidas</div><div className="valor" style={{ color: d.recal ? 'var(--rojo)' : undefined }}>{d.recal}</div>
            </Link>
            </>}
            {verInv && <Link to="/inventario" className="indicador" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="etq">Productos bajo el stock mínimo</div><div className="valor" style={{ color: d.stockBajo ? 'var(--rojo)' : undefined }}>{d.stockBajo}</div>
            </Link>}
          </div>

          {esSocio && (d.sinPrecio > 0 || d.usuariosSinSucursal > 0 || d.clientes === 0) && (
            <div className="tarjeta">
              <h2>Primeros pasos</h2>
              <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
                {d.sinPrecio > 0 && <li>{d.sinPrecio} servicio(s) sin precio base → <Link to="/admin/configuracion">Configuración › Servicios</Link></li>}
                {d.usuariosSinSucursal > 0 && <li>{d.usuariosSinSucursal} usuario(s) sin sucursal asignada → <Link to="/admin/usuarios">Usuarios</Link></li>}
                {d.clientes === 0 && <li>Carga tus clientes con la plantilla Excel → <Link to="/vehiculos/importar">Importar Excel</Link></li>}
              </ul>
            </div>
          )}
        </>
      )}
    </>
  )
}
