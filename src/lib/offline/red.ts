/** Estado de la conexión: no basta con tener Wi-Fi, hay que ver si el servidor responde */

export type EstadoServidor = 'ok' | 'caido' | 'desconocido'
let servidor: EstadoServidor = 'desconocido'
let ultimaFalla = 0
let ultimoOk = 0
const oyentes = new Set<() => void>()

export const avisar = () => oyentes.forEach((f) => f())
export const escuchar = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f) } }

export const hayRed = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false)
export const estadoServidor = (): EstadoServidor => (!hayRed() ? 'caido' : servidor)
/** ¿Conviene ir directo a lo guardado en el equipo, sin esperar al servidor? */
export const usarLocal = () => !hayRed() || (servidor === 'caido' && Date.now() - ultimaFalla < 60_000)

export function servidorRespondio() {
  ultimoOk = Date.now()
  if (servidor !== 'ok') { servidor = 'ok'; avisar() }
}
export function servidorFallo() {
  ultimaFalla = Date.now()
  if (servidor !== 'caido') { servidor = 'caido'; avisar() }
}
export const ultimaRespuesta = () => ultimoOk

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { servidor = 'desconocido'; avisar() })
  window.addEventListener('offline', () => { servidor = 'caido'; ultimaFalla = Date.now(); avisar() })
}

/** Identificador de este equipo (se crea una vez) */
export function dispositivo(): string {
  try {
    let id = localStorage.getItem('gasbol-dispositivo')
    if (!id) { id = crypto.randomUUID().slice(0, 8); localStorage.setItem('gasbol-dispositivo', id) }
    const ua = navigator.userAgent
    const tipo = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone/iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Equipo'
    return `${tipo} ${id}`
  } catch {
    return 'Equipo'
  }
}

/** Usuario dueño de la petición (del token de sesión) */
export function usuarioDeToken(auth: string | null | undefined): string {
  try {
    const t = (auth ?? '').replace(/^Bearer\s+/i, '').split('.')[1]
    if (!t) return 'anon'
    const p = JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/')))
    return p.sub ?? 'anon'
  } catch {
    return 'anon'
  }
}
