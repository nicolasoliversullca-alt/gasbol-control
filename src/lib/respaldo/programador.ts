import { supabase } from '../supabase'
import * as alm from './almacenamiento'
import * as idb from './idb'
import { bajarCopiasServidor, estaTrabajando, hacerRespaldo, respaldoDeHoyAlDia, verificarUltimo, type UltimoLocal } from './servicio'
import { emitir } from './notificaciones'

/** Servicio de programación automática (solo en computadoras de socios con carpeta elegida):
 *  - al abrir la app: baja las copias nocturnas que falten y, si pasaron 24 h, hace un respaldo
 *  - cada 10 minutos vuelve a revisar
 *  - al cerrar la pestaña sin respaldo del día al día: empieza uno y el navegador pregunta "¿Salir del sitio?" */
const CADA = 10 * 60 * 1000, VEINTICUATRO = 24 * 60 * 60 * 1000
let ultimoCambio: string | null = null
let necesitaCierre = false
let activo = false

export type EstadoProgramador = 'sin_soporte' | 'sin_carpeta' | 'sin_permiso' | 'activo'
export async function estado(): Promise<EstadoProgramador> {
  if (!alm.soportaCarpeta()) return 'sin_soporte'
  const d = await alm.carpetaGuardada(); if (!d) return 'sin_carpeta'
  return (await alm.estadoPermiso(d)) === 'granted' ? 'activo' : 'sin_permiso'
}

async function revisar() {
  try {
    const { data } = await supabase.rpc('respaldos_resumen')
    ultimoCambio = (data as { ultimo_cambio: string | null } | null)?.ultimo_cambio ?? null
    const e = await estado()
    if (e !== 'activo') { necesitaCierre = false; emitir({ tipo: 'estado' }); return }
    if (estaTrabajando()) return
    await bajarCopiasServidor(true)
    const u = await idb.leer<UltimoLocal>('ultimo')
    const sano = u ? await verificarUltimo() : false
    if (!u || !sano || Date.now() - new Date(u.fecha).getTime() >= VEINTICUATRO) {
      await hacerRespaldo('automatico', true).catch(() => { /* ya se avisó */ })
    }
    necesitaCierre = !(await respaldoDeHoyAlDia(ultimoCambio)).ok
  } catch { /* se intenta en la próxima vuelta */ }
}

function alCerrar(ev: BeforeUnloadEvent) {
  if (!necesitaCierre) return
  // el navegador no deja impedir el cierre: empieza el respaldo y pregunta "¿Salir del sitio?"
  if (!estaTrabajando()) hacerRespaldo('cierre', false).then(() => { necesitaCierre = false }).catch(() => { /* queda abierto con el aviso */ })
  ev.preventDefault(); ev.returnValue = ''
}

export function iniciar(): () => void {
  if (activo) return () => { /* ya iniciado */ }
  activo = true
  const t0 = setTimeout(revisar, 4000)
  const t = setInterval(revisar, CADA)
  const vis = () => { if (document.visibilityState === 'visible') revisar() }
  window.addEventListener('beforeunload', alCerrar)
  document.addEventListener('visibilitychange', vis)
  return () => { activo = false; clearTimeout(t0); clearInterval(t); window.removeEventListener('beforeunload', alCerrar); document.removeEventListener('visibilitychange', vis) }
}
export const revisarAhora = revisar
