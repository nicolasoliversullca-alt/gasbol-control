/** Base de datos del equipo (IndexedDB) para trabajar sin Internet */

const NOMBRE = 'gasbol-offline'
const VERSION = 1
export type Almacen = 'respuestas' | 'tablas' | 'cola' | 'ajustes'

let abierta: Promise<IDBDatabase> | null = null

export function abrir(): Promise<IDBDatabase> {
  if (abierta) return abierta
  abierta = new Promise((ok, mal) => {
    const r = indexedDB.open(NOMBRE, VERSION)
    r.onupgradeneeded = () => {
      const db = r.result
      if (!db.objectStoreNames.contains('respuestas')) db.createObjectStore('respuestas')   // lecturas guardadas
      if (!db.objectStoreNames.contains('tablas')) db.createObjectStore('tablas')           // filas por tabla (para buscar sin Internet)
      if (!db.objectStoreNames.contains('cola')) db.createObjectStore('cola', { keyPath: 'id' }) // operaciones pendientes e historial
      if (!db.objectStoreNames.contains('ajustes')) db.createObjectStore('ajustes')         // clave de cifrado, equipo, fechas
    }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => { abierta = null; mal(r.error) }
    r.onblocked = () => { abierta = null; mal(new Error('La base del equipo está bloqueada por otra pestaña')) }
  })
  return abierta
}

function tx<T>(alm: Almacen, modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return abrir().then((db) => new Promise<T>((ok, mal) => {
    const t = db.transaction(alm, modo)
    const s = t.objectStore(alm)
    const req = fn(s)
    t.oncomplete = () => ok(req ? (req as IDBRequest<T>).result : (undefined as T))
    t.onerror = () => mal(t.error)
    t.onabort = () => mal(t.error ?? new Error('Operación cancelada'))
  }))
}

export const leer = <T = unknown>(alm: Almacen, clave: IDBValidKey) => tx<T>(alm, 'readonly', (s) => s.get(clave) as IDBRequest<T>)
export const guardar = (alm: Almacen, valor: unknown, clave?: IDBValidKey) => tx<IDBValidKey>(alm, 'readwrite', (s) => (clave === undefined ? s.put(valor) : s.put(valor, clave)))
export const borrar = (alm: Almacen, clave: IDBValidKey) => tx<undefined>(alm, 'readwrite', (s) => s.delete(clave))
export const todos = <T = unknown>(alm: Almacen) => tx<T[]>(alm, 'readonly', (s) => s.getAll() as IDBRequest<T[]>)
export const claves = (alm: Almacen) => tx<IDBValidKey[]>(alm, 'readonly', (s) => s.getAllKeys())
export const vaciar = (alm: Almacen) => tx<undefined>(alm, 'readwrite', (s) => s.clear())
