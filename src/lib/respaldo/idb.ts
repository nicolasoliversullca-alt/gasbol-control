/** Guardado pequeño en el navegador (IndexedDB) para recordar la carpeta y el último respaldo de ESTA computadora */
const BD = 'gasbol-respaldos', ALM = 'config'
function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BD, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(ALM)
    r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error)
  })
}
export async function leer<T>(k: string): Promise<T | undefined> {
  const db = await abrir()
  return new Promise((ok, mal) => { const q = db.transaction(ALM).objectStore(ALM).get(k); q.onsuccess = () => ok(q.result as T); q.onerror = () => mal(q.error) })
}
export async function guardar(k: string, v: unknown): Promise<void> {
  const db = await abrir()
  return new Promise((ok, mal) => { const t = db.transaction(ALM, 'readwrite'); t.objectStore(ALM).put(v, k); t.oncomplete = () => ok(); t.onerror = () => mal(t.error) })
}
export async function borrar(k: string): Promise<void> {
  const db = await abrir()
  return new Promise((ok, mal) => { const t = db.transaction(ALM, 'readwrite'); t.objectStore(ALM).delete(k); t.oncomplete = () => ok(); t.onerror = () => mal(t.error) })
}
/** Identificador de esta computadora (para el historial) */
export function equipo(): string {
  let e = localStorage.getItem('gasbol-equipo')
  if (!e) {
    const ua = navigator.userAgent
    const so = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : /iPhone|iPad/.test(ua) ? 'iOS' : 'Equipo'
    e = `${so}-${crypto.randomUUID().slice(0, 6)}`; localStorage.setItem('gasbol-equipo', e)
  }
  return e
}
