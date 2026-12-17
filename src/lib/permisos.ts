import type { Perfil, Puesto, Rol } from '../types'

export type Nivel = 'ninguno' | 'ver' | 'editar'
export type Permisos = Partial<Record<string, 'ver' | 'editar'>>

export interface Modulo {
  clave: string
  titulo: string
  ruta: string
  grupo: string
  fase?: number
  /** false = solo socios (no se asigna a otros usuarios) */
  asignable: boolean
  /** qué significa "modificar" en este módulo */
  ayuda: string
}

export const MODULOS: Modulo[] = [
  { clave: 'vehiculos', titulo: 'Clientes y vehículos', ruta: '/vehiculos', grupo: 'Día a día', asignable: true, ayuda: 'Registrar y editar clientes, vehículos y cilindros; importar Excel' },
  { clave: 'ordenes', titulo: 'Órdenes de trabajo', ruta: '/ordenes', grupo: 'Día a día', asignable: true, ayuda: 'Abrir órdenes, marcar trabajos y anotar repuestos' },
  { clave: 'caja', titulo: 'Caja y cierre', ruta: '/caja', grupo: 'Día a día', asignable: true, ayuda: 'Cobrar, caja chica y preparar el cierre' },
  { clave: 'seguimiento', titulo: 'Por avisar', ruta: '/seguimiento', grupo: 'Día a día', asignable: true, ayuda: 'Enviar avisos y anotar el resultado' },
  { clave: 'alertas', titulo: 'Alertas', ruta: '/alertas', grupo: 'Día a día', asignable: true, ayuda: 'Marcar alertas como atendidas' },
  { clave: 'programa', titulo: 'Programa del gobierno', ruta: '/programa', grupo: 'Dinero e inventario', asignable: true, ayuda: 'Registrar envíos, observaciones y pagos del programa' },
  { clave: 'inventario', titulo: 'Inventario', ruta: '/inventario', grupo: 'Dinero e inventario', asignable: true, ayuda: 'Ver: stock y movimientos · Modificar: pedir ajustes, enviar y recibir traspasos' },
  { clave: 'compras', titulo: 'Compras', ruta: '/compras', grupo: 'Dinero e inventario', asignable: true, ayuda: 'Registrar compras y pedir sus pagos (los socios aprueban la compra y el pago)' },
  { clave: 'gastos_fijos', titulo: 'Gastos fijos', ruta: '/gastos-fijos', grupo: 'Dinero e inventario', asignable: false, ayuda: '' },
  { clave: 'flujo', titulo: 'Flujo de caja', ruta: '/flujo', grupo: 'Dinero e inventario', asignable: false, ayuda: '' },
  { clave: 'finanzas', titulo: 'Finanzas', ruta: '/finanzas', grupo: 'Gestión', asignable: true, ayuda: 'Autorizar ventas a crédito, cargar presupuesto y montos reales, anular devoluciones' },
  { clave: 'rentabilidad', titulo: 'Rentabilidad y reportes', ruta: '/rentabilidad', grupo: 'Gestión', asignable: true, ayuda: 'Solo se ve: estado de resultados, rentabilidad, rankings y flujo real' },
  { clave: 'costos', titulo: 'Costos y ganancia', ruta: '/costos', grupo: 'Gestión', asignable: false, ayuda: '' },
  { clave: 'personal', titulo: 'Personal', ruta: '/personal', grupo: 'Gestión', asignable: true, ayuda: 'Registrar personal y adelantos' },
  { clave: 'metas', titulo: 'Metas', ruta: '/metas', grupo: 'Gestión', asignable: true, ayuda: 'Ver avance (definir metas: solo socios)' },
  { clave: 'reportes', titulo: 'Reportes', ruta: '/reportes', grupo: 'Gestión', asignable: true, ayuda: 'Descargar reportes' },
  { clave: 'usuarios', titulo: 'Usuarios', ruta: '/admin/usuarios', grupo: 'Administración', asignable: false, ayuda: '' },
  { clave: 'configuracion', titulo: 'Configuración', ruta: '/admin/configuracion', grupo: 'Administración', asignable: false, ayuda: '' },
  { clave: 'respaldo', titulo: 'Respaldos', ruta: '/admin/respaldos', grupo: 'Administración', asignable: false, ayuda: '' },
  { clave: 'identidad', titulo: 'Identidad corporativa', ruta: '/admin/identidad', grupo: 'Administración', asignable: false, ayuda: '' },
  { clave: 'auditoria', titulo: 'Auditoría', ruta: '/auditoria', grupo: 'Administración', asignable: false, ayuda: '' },
  { clave: 'manuales', titulo: 'Manuales', ruta: '/manuales', grupo: 'Administración', asignable: false, ayuda: '' },
]

export const MODULOS_ASIGNABLES = MODULOS.filter((m) => m.asignable)

/** Permisos sugeridos al elegir un rol (igual que en la base de datos) */
export function permisosPorRol(rol: Rol): Permisos {
  switch (rol) {
    case 'secretaria':
      return { vehiculos: 'editar', ordenes: 'editar', caja: 'editar', seguimiento: 'editar', alertas: 'ver', programa: 'editar', inventario: 'ver', compras: 'editar' }
    case 'tecnico':
    case 'ayudante':
      return { ordenes: 'editar' }
    default:
      return {}
  }
}

/** Permisos sugeridos por puesto (igual que en la base de datos) */
export function permisosPorPuesto(p: Puesto): Permisos {
  switch (p) {
    case 'gerencia': return { vehiculos: 'ver', ordenes: 'ver', caja: 'ver', seguimiento: 'ver', alertas: 'ver', programa: 'ver', inventario: 'ver', compras: 'ver', personal: 'ver', metas: 'ver', reportes: 'editar', finanzas: 'ver', rentabilidad: 'ver' }
    case 'contabilidad': return { caja: 'ver', programa: 'ver', inventario: 'ver', compras: 'ver', reportes: 'editar', finanzas: 'editar', rentabilidad: 'ver' }
    case 'compras': return { inventario: 'editar', compras: 'editar', finanzas: 'ver' }
    case 'ventas': return { vehiculos: 'editar', ordenes: 'editar', caja: 'editar', seguimiento: 'editar', alertas: 'ver', programa: 'editar', inventario: 'ver' }
    case 'encargado': return { vehiculos: 'editar', ordenes: 'editar', caja: 'editar', seguimiento: 'editar', alertas: 'editar', programa: 'editar', inventario: 'editar', compras: 'editar', personal: 'ver', metas: 'ver', reportes: 'ver', finanzas: 'ver', rentabilidad: 'ver' }
  }
}

/** Gerencia y Contabilidad ven los reportes financieros de todas las sucursales */
export const veTodas = (perfil: Perfil | null) => !!perfil && (perfil.rol === 'socio' || perfil.puesto === 'gerencia' || perfil.puesto === 'contabilidad')

export function nivelDe(perfil: Perfil | null, clave: string): Nivel {
  if (!perfil || !perfil.activo) return 'ninguno'
  if (perfil.rol === 'socio') return 'editar'
  const m = MODULOS.find((x) => x.clave === clave)
  if (m && !m.asignable) return 'ninguno'
  if (!perfil.sucursal_id) return 'ninguno'
  return (perfil.permisos ?? {})[clave] ?? 'ninguno'
}

export function puede(perfil: Perfil | null, clave: string, nivel: 'ver' | 'editar' = 'ver'): boolean {
  const n = nivelDe(perfil, clave)
  return nivel === 'ver' ? n !== 'ninguno' : n === 'editar'
}

export function resumenPermisos(p: Permisos): string {
  const v = Object.values(p)
  const e = v.filter((x) => x === 'editar').length
  const s = v.filter((x) => x === 'ver').length
  if (!e && !s) return 'Sin módulos'
  return [e && `${e} modifica`, s && `${s} solo ve`].filter(Boolean).join(' · ')
}

/** Quién puede abrir órdenes y ventas nuevas (el técnico y el ayudante no) */
export const abreOrdenes = (perfil: Perfil | null) => !!perfil && perfil.rol !== 'tecnico' && perfil.rol !== 'ayudante'
