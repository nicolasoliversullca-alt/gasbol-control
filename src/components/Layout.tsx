import { abreOrdenes } from '../lib/permisos'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useIdentidad } from '../hooks/useIdentidad'
import { ROLES } from '../types'
import { MODULOS } from '../lib/permisos'
import { estiloFondo, urlPublica } from '../lib/identidad'
import Logo from './Logo'
import Icono, { ICONOS, iconizar, nodoIcono, type NombreIcono } from './Icono'
import Bienvenida from './Bienvenida'
import AvisoRespaldo from './AvisoRespaldo'
import Conexion, { AvisoSincronizado } from './Conexion'
import { iniciar as iniciarRespaldos } from '../lib/respaldo/programador'
import { supabase } from '../lib/supabase'

const GRUPOS = ['Día a día', 'Dinero e inventario', 'Gestión', 'Administración']

export default function Layout() {
  const { perfil, salir, nombreSucursal, puede } = useAuth()
  const { empresa, fondo } = useIdentidad()
  const [abierto, setAbierto] = useState(false)
  const loc = useLocation()
  const enNueva = loc.pathname === '/ordenes/nueva' || loc.pathname === '/ordenes/venta'
  const principal = useRef<HTMLElement>(null)
  useEffect(() => setAbierto(false), [loc.pathname])
  const [nAlertas, setNAlertas] = useState(0)
  const [nSolic, setNSolic] = useState(0)
  const verAlertas = !!perfil && puede('alertas')
  useEffect(() => {
    if (!verAlertas) return
    const leer = () => supabase.rpc('mis_alertas').then(({ data }) => setNAlertas(((data as unknown[]) ?? []).length))
    leer(); const t = setInterval(leer, 5 * 60 * 1000)
    return () => clearInterval(t)
  }, [verAlertas, loc.pathname === '/alertas'])
  // pedidos de "Olvidé mi contraseña" (solo socios)
  const esSocioYo = perfil?.rol === 'socio'
  useEffect(() => {
    if (!esSocioYo) return
    const leer = () => supabase.from('solicitudes_clave').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente').then(({ count }) => setNSolic(count ?? 0))
    leer(); const t = setInterval(leer, 2 * 60 * 1000)
    return () => clearInterval(t)
  }, [esSocioYo, loc.pathname])
  // respaldos automáticos (solo en computadoras de socios)
  useEffect(() => { if (esSocioYo) return iniciarRespaldos() }, [esSocioYo])
  // iconos automáticos en los botones de cada pantalla y de las ventanas
  useEffect(() => {
    // icono del módulo en el título de la pantalla
    const ruta = loc.pathname
    const mod = ruta === '/' ? 'inicio' : ruta.startsWith('/mi-cuenta') ? 'cuenta'
      : [...MODULOS].sort((a, b) => b.ruta.length - a.ruta.length).find((m) => ruta.startsWith(m.ruta))?.clave
    const n = (mod && mod in ICONOS ? mod : null) as NombreIcono | null
    const poner = () => {
      iconizar(document.body)
      const h = principal.current?.querySelector('h1')
      if (h && n && !h.querySelector('svg')) h.prepend(nodoIcono(n, 24))
    }
    poner()
    const obs = new MutationObserver(poner)
    obs.observe(document.body, { childList: true, subtree: true })
    return () => obs.disconnect()
  }, [loc.pathname])
  if (!perfil) return null
  const rol = perfil.rol
  // fondo: el personal del usuario; si no tiene, el de la empresa
  const fondoPersonal = urlPublica(perfil.fondo_personal)
  const estilo = fondoPersonal ? estiloFondo(fondoPersonal, perfil.fondo_ajuste ?? 'cover', 'center')
    : estiloFondo(fondo, empresa.fondo_ajuste, empresa.fondo_posicion)

  return (
    <div className={'app' + (fondoPersonal || fondo ? ' con-fondo' : '')}>
      {(fondoPersonal || fondo) && <div className="capa-fondo" style={{ ...estilo, backgroundAttachment: 'scroll' }} />}
      <div className="barra-movil vidrio-oscuro">
        <button onClick={() => setAbierto(true)} aria-label="Abrir menú"><Icono n="menu" tam={24} /></button>
        <Logo sub={false} />
        <Conexion compacto />
      </div>
      <aside className={'menu vidrio-oscuro' + (abierto ? ' abierto' : '')}>
        <div className="marca"><Logo /></div>
        <nav>
          {GRUPOS.map((g) => {
            const items = MODULOS.filter((m) => m.grupo === g && puede(m.clave))
            if (g !== 'Día a día' && !items.length) return null
            return (
              <div key={g}>
                <div className="grupo">{g}</div>
                {g === 'Día a día' && <NavLink to="/" end><Icono n="inicio" /><span className="txt">Inicio</span></NavLink>}
                {g === 'Día a día' && puede('ordenes', 'editar') && abreOrdenes(perfil) && (
                  <NavLink to="/ordenes/nueva" className={() => 'nueva-orden' + (enNueva ? ' active' : '')}><Icono n="nueva_orden" /><span className="txt">Nueva orden de trabajo</span></NavLink>
                )}
                {items.map((m) => (
                  <NavLink key={m.clave} to={m.ruta}
                    className={({ isActive }) => (m.clave === 'ordenes' && enNueva) ? '' : (isActive ? 'active' : '')}>
                    <Icono n={(m.clave in ICONOS ? m.clave : 'lista') as NombreIcono} />
                    <span className="txt">{m.titulo}</span>
                    {m.clave === 'alertas' && nAlertas > 0 && <span className="chip rojo" style={{ marginLeft: 'auto', padding: '0 7px' }}>{nAlertas}</span>}
                    {m.clave === 'usuarios' && nSolic > 0 && <span className="chip rojo" style={{ marginLeft: 'auto', padding: '0 7px' }} title="Pidieron restablecer su contraseña">{nSolic}</span>}
                    {!puede(m.clave, 'editar') && <span className="fase" title="Solo puede ver">👁</span>}
                  </NavLink>
                ))}
              </div>
            )
          })}
        </nav>
        <div className="pie">
          <Conexion />
          <NavLink to="/mi-cuenta" className="mi-cuenta">
            <Icono n="cuenta" /><strong>{perfil.nombre ?? perfil.email}</strong>
          </NavLink>
          <div className="rol">
            {ROLES.find((r) => r.valor === rol)?.etiqueta}
            {perfil.es_principal && ' · principal'}
            {' · '}
            {rol === 'socio' ? 'Ambas sucursales' : nombreSucursal(perfil.sucursal_id)}
          </div>
          <button className="sec chico" style={{ marginTop: 10 }} onClick={salir}>Cerrar sesión</button>
        </div>
      </aside>
      {abierto && <div className="velo-menu" onClick={() => setAbierto(false)} />}
      <main className="contenido" ref={principal}>
        <Outlet />
      </main>
      {!perfil.bienvenida_vista && <Bienvenida />}
      {rol === 'socio' && <AvisoRespaldo />}
      <AvisoSincronizado />
    </div>
  )
}
