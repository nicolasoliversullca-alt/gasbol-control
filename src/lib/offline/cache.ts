/** Lo que la app ya vio, guardado en el equipo para consultarlo sin Internet */
import { borrar, claves, guardar, leer, todos } from './idb'
import { cifrar, descifrar, type Cifrado } from './cifrado'

export interface RespuestaGuardada { status: number; headers: Record<string, string>; body: string }
interface Registro { ts: number; u: string; v: Cifrado | string }

const MAX_RESPUESTAS = 3000
const DIAS_MAX = 45

// ---------- respuestas completas (por dirección + datos enviados) ----------
// tras cerrar sesión, las lecturas que estaban en camino no se vuelven a guardar
let salio: { u: string; hasta: number } | null = null
const recienSalio = (u: string) => !!salio && salio.u === u && Date.now() < salio.hasta

export async function guardarRespuesta(clave: string, usuario: string, r: RespuestaGuardada) {
  if (recienSalio(usuario)) return
  await guardar('respuestas', { ts: Date.now(), u: usuario, v: await cifrar(r) } as Registro, clave)
  if (Math.random() < 0.03) void podar()
}
export async function leerRespuesta(clave: string): Promise<(RespuestaGuardada & { ts: number }) | undefined> {
  const reg = await leer<Registro>('respuestas', clave).catch(() => undefined)
  if (!reg) return undefined
  const r = await descifrar<RespuestaGuardada>(reg.v)
  return r ? { ...r, ts: reg.ts } : undefined
}
async function podar() {
  const ks = await claves('respuestas')
  const regs = await todos<Registro>('respuestas')
  const limite = Date.now() - DIAS_MAX * 864e5
  const orden = ks.map((k, i) => ({ k, ts: regs[i]?.ts ?? 0 })).sort((a, b) => a.ts - b.ts)
  const sobran = Math.max(orden.length - MAX_RESPUESTAS, 0)
  for (const [i, x] of orden.entries()) if (i < sobran || x.ts < limite) await borrar('respuestas', x.k)
}

// ---------- filas por tabla (para buscar y filtrar sin Internet) ----------
type Filas = Record<string, Record<string, unknown>>
const memoria = new Map<string, Filas>()
const pendientesEscribir = new Set<string>()
let temporizador: ReturnType<typeof setTimeout> | null = null

const cargando = new Map<string, Promise<Filas>>()
async function filasDe(usuario: string, tabla: string): Promise<Filas> {
  const k = `${usuario}|${tabla}`
  if (memoria.has(k)) return memoria.get(k)!
  // una sola lectura a la vez por tabla (evita que una copia vieja pise a la nueva)
  if (!cargando.has(k)) {
    cargando.set(k, (async () => {
      const reg = await leer<Registro>('tablas', k).catch(() => undefined)
      const f = (reg && (await descifrar<Filas>(reg.v))) || {}
      if (!memoria.has(k)) memoria.set(k, f)
      cargando.delete(k)
      return memoria.get(k)!
    })())
  }
  return cargando.get(k)!
}
async function escribirPendientes() {
  if (temporizador) { clearTimeout(temporizador); temporizador = null }
  const lista = [...pendientesEscribir]; pendientesEscribir.clear()
  for (const kk of lista) {
    const f = memoria.get(kk)
    if (f) await guardar('tablas', { ts: Date.now(), u: kk.split('|')[0], v: await cifrar(f) } as Registro, kk).catch(() => {})
  }
}
function programarEscritura(k: string) {
  pendientesEscribir.add(k)
  if (temporizador) return
  temporizador = setTimeout(() => void escribirPendientes(), 250)
}
// al cerrar o cambiar de pestaña se guarda de inmediato
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void escribirPendientes())
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void escribirPendientes() })
}
/** Guarda las filas que trajo el servidor (solo las del nivel principal, con su id) */
export async function recordarFilas(usuario: string, tabla: string, filas: unknown) {
  if (recienSalio(usuario)) return
  const lista = Array.isArray(filas) ? filas : filas && typeof filas === 'object' ? [filas] : []
  if (!lista.length) return
  const f = await filasDe(usuario, tabla)
  let cambio = false
  for (const x of lista as Record<string, unknown>[]) {
    if (!x || typeof x !== 'object' || x.id == null) continue
    const id = String(x.id)
    // las relaciones incrustadas también se recuerdan en su propia tabla
    for (const [col, val] of Object.entries(x)) {
      if (val && typeof val === 'object' && /^[a-z_]+$/.test(col) && col !== 'despues' && col !== 'antes') {
        void recordarFilas(usuario, col, val)
      }
    }
    f[id] = { ...(f[id] ?? {}), ...x }
    cambio = true
  }
  if (cambio) programarEscritura(`${usuario}|${tabla}`)
}
export async function filaGuardada(usuario: string, tabla: string, id: string) {
  return (await filasDe(usuario, tabla))[id]
}
export async function olvidarUsuario(usuario: string) {
  salio = { u: usuario, hasta: Date.now() + 5000 }
  for (const k of [...pendientesEscribir]) if (k.startsWith(usuario + '|')) pendientesEscribir.delete(k)
  for (const k of await claves('respuestas')) if (String(k).startsWith(usuario + '|')) await borrar('respuestas', k)
  for (const k of await claves('tablas')) if (String(k).startsWith(usuario + '|')) await borrar('tablas', k)
  for (const k of [...memoria.keys()]) if (k.startsWith(usuario + '|')) memoria.delete(k)
}

// ---------- consulta local tipo PostgREST (filtros simples) ----------
const singular = (t: string) => (t.endsWith('es') && !t.endsWith('ces') ? [t.slice(0, -2), t.slice(0, -1)] : [t.slice(0, -1)])

function compara(v: unknown, op: string, arg: string): boolean | null {
  const s = v == null ? null : String(v)
  const num = (x: string) => Number(x)
  switch (op) {
    case 'eq': return s !== null && (s === arg || (typeof v === 'number' && Number(arg) === v) || (typeof v === 'boolean' && String(v) === arg))
    case 'neq': return s === null || s !== arg
    case 'gt': return s !== null && (isNaN(num(arg)) ? s > arg : Number(v) > num(arg))
    case 'gte': return s !== null && (isNaN(num(arg)) ? s >= arg : Number(v) >= num(arg))
    case 'lt': return s !== null && (isNaN(num(arg)) ? s < arg : Number(v) < num(arg))
    case 'lte': return s !== null && (isNaN(num(arg)) ? s <= arg : Number(v) <= num(arg))
    case 'like': case 'ilike': {
      if (s === null) return false
      const re = new RegExp('^' + arg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/%/g, '.*') + '$', op === 'ilike' ? 'i' : '')
      return re.test(s)
    }
    case 'is': return arg === 'null' ? v == null : arg === 'true' ? v === true : arg === 'false' ? v === false : null
    case 'in': {
      const vals = arg.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, ''))
      return s !== null && vals.includes(s)
    }
    default: return null // operador no soportado sin Internet
  }
}

/** Lee el parámetro select y devuelve las relaciones incrustadas: [{alias, tabla}] */
function relaciones(select: string): { alias: string; tabla: string }[] {
  const out: { alias: string; tabla: string }[] = []
  let nivel = 0, token = ''
  for (const ch of select + ',') {
    if (ch === '(') { if (nivel === 0) { const t = token.trim(); const [a, b] = t.includes(':') ? t.split(':') : [t, t]; out.push({ alias: a.trim(), tabla: b.replace(/!.*$/, '').trim() }) } nivel++ }
    else if (ch === ')') nivel--
    else if (ch === ',' && nivel === 0) token = ''
    else if (nivel === 0) token += ch
  }
  return out
}

/** Responde una lectura GET de una tabla usando las filas guardadas. null = no se puede. */
export async function consultaLocal(usuario: string, url: URL): Promise<unknown[] | null> {
  const tabla = url.pathname.split('/').pop()!
  const f = await filasDe(usuario, tabla)
  let filas = Object.values(f)
  if (!filas.length && !(await leer('tablas', `${usuario}|${tabla}`).catch(() => undefined))) return null
  for (const [k, v] of url.searchParams) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
    if (k === 'or' || k === 'and' || k.includes('.')) return null
    let neg = false, val = v
    if (val.startsWith('not.')) { neg = true; val = val.slice(4) }
    const p = val.indexOf('.')
    if (p < 0) return null
    const op = val.slice(0, p), arg = val.slice(p + 1)
    // si la fila guardada no tiene esa columna, no se descarta (se registró sin Internet)
    const prueba = filas.map((r) => (k in r ? compara(r[k], op, arg) : true))
    if (prueba.some((x) => x === null)) return null
    filas = filas.filter((_, i) => (neg ? !prueba[i] : prueba[i]))
  }
  // orden
  const orden = url.searchParams.getAll('order').join(',').split(',').filter(Boolean)
  if (orden.length) {
    filas = [...filas].sort((a, b) => {
      for (const o of orden) {
        const [col, dir] = o.split('.')
        const x = a[col] as string | number, y = b[col] as string | number
        if (x === y) continue
        const c = x == null ? 1 : y == null ? -1 : x < y ? -1 : 1
        return dir === 'desc' ? -c : c
      }
      return 0
    })
  }
  const off = Number(url.searchParams.get('offset') || 0), lim = Number(url.searchParams.get('limit') || 0)
  filas = filas.slice(off, lim ? off + lim : undefined)
  // relaciones incrustadas (un nivel)
  const rels = relaciones(url.searchParams.get('select') ?? '*')
  if (rels.length) {
    const padre = singular(tabla)
    filas = await Promise.all(filas.map(async (r) => {
      const x = { ...r }
      for (const { alias, tabla: t } of rels) {
        const fk = singular(t).map((s) => `${s}_id`).find((c) => c in r)
        if (fk) x[alias] = r[fk] == null ? null : (await filasDe(usuario, t))[String(r[fk])] ?? null
        else {
          const hijos = Object.values(await filasDe(usuario, t))
          const col = padre.map((s) => `${s}_id`).find((c) => hijos.some((h) => c in h))
          x[alias] = col ? hijos.filter((h) => String(h[col]) === String(r.id)) : []
        }
      }
      return x
    }))
  }
  return filas
}
