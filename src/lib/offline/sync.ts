/** Envía al servidor, una por una y en orden, las operaciones guardadas sin Internet */
import { supabase } from '../supabase'
import { actualizar, limpiarHistorial, listar, type Operacion } from './cola'
import { avisar, dispositivo, escuchar, hayRed, servidorFallo, servidorRespondio, usuarioDeToken } from './red'
import { guardar, leer } from './idb'

export interface EstadoSync { sincronizando: boolean; hechas: number; total: number; ultima: string | null; error: string | null }
let estado: EstadoSync = { sincronizando: false, hechas: 0, total: 0, ultima: null, error: null }
export const estadoSync = () => estado
const poner = (c: Partial<EstadoSync>) => { estado = { ...estado, ...c }; avisar() }

let reintento = 5_000
let programado: ReturnType<typeof setTimeout> | null = null

async function usuarioActual(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  return data.session ? usuarioDeToken('Bearer ' + data.session.access_token) : 'anon'
}

/** Comprueba si el servidor responde de verdad (no basta con el Wi-Fi) */
export async function probarServidor(): Promise<boolean> {
  if (!hayRed()) { servidorFallo(); return false }
  try {
    const { error } = await supabase.rpc('sync_ping')
    // si la función aún no existe (falta el SQL 14) el servidor igual respondió
    if (error && /fetch|network|Failed|SIN_INTERNET/i.test(error.message + (error.code ?? ''))) { servidorFallo(); return false }
    servidorRespondio()
    return true
  } catch {
    servidorFallo()
    return false
  }
}

async function enviar(op: Operacion): Promise<'sigue' | 'parar'> {
  await actualizar(op.id, { estado: 'enviando' })
  const { data, error } = await supabase.rpc('sync_ejecutar', {
    p_op: op.id, p_tipo: op.tipo, p_args: op.args, p_dispositivo: op.dispositivo || dispositivo(), p_creado: op.creado, p_desc: op.descripcion,
  })
  if (error) {
    const sinRed = /fetch|network|Failed|SIN_INTERNET|aborted/i.test((error.message ?? '') + (error.code ?? ''))
    const falta14 = /sync_ejecutar/.test(error.message ?? '') && /function|find|exist/i.test(error.message ?? '')
    if (sinRed) servidorFallo()
    await actualizar(op.id, {
      estado: 'error', intentos: op.intentos + 1,
      error: falta14 ? 'Falta pegar el archivo 14_sin_internet.sql en Supabase (una sola vez).' : sinRed ? 'Sin conexión: se reintentará sola.' : error.message,
    })
    return 'parar' // se respeta el orden: no se salta a la siguiente
  }
  servidorRespondio()
  const r = data as { estado: 'aplicado' | 'rechazado' | 'conflicto'; resultado: unknown; error: string | null }
  await actualizar(op.id, { estado: r.estado, resultado: r.resultado, error: r.error, sincronizado: new Date().toISOString(), intentos: op.intentos + 1 })
  if (op.objeto === 'crear_orden' && r.estado === 'aplicado' && typeof r.resultado === 'string') {
    await guardar('ajustes', r.resultado, `orden-de-${op.id}`)
  }
  return 'sigue'
}

/** Sincroniza todo lo pendiente de este usuario. Devuelve cuántas se aplicaron. */
export async function sincronizar(): Promise<number> {
  if (estado.sincronizando) return 0
  const hacer = async () => {
    const usuario = await usuarioActual()
    if (usuario === 'anon') return 0
    const pendientes = (await listar(usuario)).filter((o) => o.estado === 'pendiente' || o.estado === 'error' || o.estado === 'enviando')
    if (!pendientes.length) { poner({ error: null }); return 0 }
    if (!(await probarServidor())) { poner({ error: 'Sin conexión con el servidor' }); return 0 }
    poner({ sincronizando: true, hechas: 0, total: pendientes.length, error: null })
    let aplicadas = 0
    try {
      for (const op of pendientes) {
        const r = await enviar(op)
        poner({ hechas: estado.hechas + 1 })
        if (r === 'parar') { poner({ error: 'La sincronización se detuvo; se reintentará sola.' }); break }
        const actual = (await listar(usuario)).find((x) => x.id === op.id)
        if (actual?.estado === 'aplicado') aplicadas++
      }
    } finally {
      poner({ sincronizando: false, ultima: estado.error ? estado.ultima : new Date().toISOString() })
      if (!estado.error) await guardar('ajustes', new Date().toISOString(), 'ultima-sync')
    }
    if (aplicadas) window.dispatchEvent(new CustomEvent('gasbol:sincronizado', { detail: aplicadas }))
    const quedan = (await listar(usuario)).some((o) => o.estado === 'pendiente' || o.estado === 'error')
    if (quedan) { reintento = Math.min(reintento * 2, 5 * 60_000); programar(reintento) } else reintento = 5_000
    return aplicadas
  }
  // una sola pestaña sincroniza a la vez
  const locks = (navigator as Navigator & { locks?: LockManager }).locks
  return locks ? (locks.request('gasbol-sync', { ifAvailable: true }, async (l) => (l ? hacer() : 0)) as unknown as Promise<number>) : hacer()
}

function programar(ms: number) {
  if (programado) clearTimeout(programado)
  programado = setTimeout(() => { programado = null; void sincronizar() }, ms)
}

let iniciado = false
/** Arranca la sincronización automática (al abrir, al volver Internet, al volver a la app y cada minuto) */
export function iniciarSincronizacion() {
  if (iniciado) return
  iniciado = true
  void leer<string>('ajustes', 'ultima-sync').then((u) => u && poner({ ultima: u })).catch(() => {})
  void limpiarHistorial().catch(() => {})
  try { void navigator.storage?.persist?.() } catch { /* opcional */ }
  window.addEventListener('online', () => { reintento = 5_000; programar(1500) })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') programar(800) })
  window.addEventListener('gasbol:pendiente', () => programar(3000))
  setInterval(() => { if (document.visibilityState === 'visible') { void probarServidor().then((ok) => { if (ok) void sincronizar() }) } }, 60_000)
  // el service worker avisa cuando el navegador recupera conexión en segundo plano
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data === 'gasbol-sincronizar') programar(500) })
  escuchar(() => {})
  programar(1500)
}
