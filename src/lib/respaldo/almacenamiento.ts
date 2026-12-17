import * as idb from './idb'

/** Servicio de almacenamiento: carpeta elegida por el usuario en su computadora (Chrome y Edge de escritorio).
 *  El navegador no deja ver la ruta completa: se muestra el nombre de la carpeta. */
type Dir = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>
}
declare global { interface Window { showDirectoryPicker?: (o?: { id?: string; mode?: 'readwrite'; startIn?: string }) => Promise<FileSystemDirectoryHandle>; showOpenFilePicker?: (o?: object) => Promise<FileSystemFileHandle[]> } }

export const PREFIJO = 'GasBol_Respaldo_'
export const soportaCarpeta = () => typeof window.showDirectoryPicker === 'function'

let memoria: Dir | undefined
/** Recuerda la carpeta en esta sesión y en esta computadora */
export async function usarCarpeta(d: Dir) { memoria = d; await idb.guardar('carpeta', d) }

export async function elegirCarpeta(): Promise<Dir> {
  if (!soportaCarpeta()) throw new Error('Este navegador no permite elegir carpetas. Usa Google Chrome o Microsoft Edge en una computadora.')
  const d = (await window.showDirectoryPicker!({ id: 'gasbol-respaldos', mode: 'readwrite', startIn: 'documents' })) as Dir
  await probarEscritura(d)
  await usarCarpeta(d)
  return d
}
/** Crea una subcarpeta "Respaldos GasBol" dentro de la elegida (si el usuario lo autoriza) */
export async function crearSubcarpeta(padre: Dir, nombre = 'Respaldos GasBol'): Promise<Dir> {
  const d = (await padre.getDirectoryHandle(nombre, { create: true })) as Dir
  await probarEscritura(d); await usarCarpeta(d)
  return d
}
export async function carpetaGuardada(): Promise<Dir | undefined> {
  if (!memoria) { try { memoria = await idb.leer<Dir>('carpeta') } catch { memoria = undefined } }
  return memoria
}
export async function olvidarCarpeta() { memoria = undefined; await idb.borrar('carpeta') }

export async function estadoPermiso(d: Dir): Promise<PermissionState> {
  try { return await d.queryPermission({ mode: 'readwrite' }) } catch { return 'denied' }
}
/** Pide permiso (necesita un clic del usuario) */
export async function pedirPermiso(d: Dir): Promise<boolean> {
  try { return (await d.requestPermission({ mode: 'readwrite' })) === 'granted' } catch { return false }
}
/** Comprueba que la carpeta exista y se pueda escribir */
export async function probarEscritura(d: Dir) {
  const n = `.prueba-gasbol-${Date.now()}`
  const f = await d.getFileHandle(n, { create: true })
  const w = await f.createWritable(); await w.write('ok'); await w.close()
  await d.removeEntry(n)
}

/** Guarda el ZIP. createWritable escribe en un archivo temporal del sistema (.crswap) y solo al cerrar
 *  lo reemplaza de golpe: nunca queda un respaldo a medias con el nombre final. */
export async function guardarArchivo(d: Dir, nombre: string, bytes: Uint8Array) {
  const f = await d.getFileHandle(nombre, { create: true })
  const w = await f.createWritable({ keepExistingData: false })
  try { await w.write(bytes as unknown as BufferSource); await w.close() } catch (e) { try { await w.abort() } catch { /* nada */ } ; try { await d.removeEntry(nombre) } catch { /* nada */ } ; throw e }
}
export async function leerArchivo(d: Dir, nombre: string): Promise<Uint8Array> {
  const f = await (await d.getFileHandle(nombre)).getFile()
  return new Uint8Array(await f.arrayBuffer())
}
export async function borrarArchivo(d: Dir, nombre: string) { await d.removeEntry(nombre) }

export interface ArchivoCarpeta { nombre: string; tamano: number; modificado: number }
export async function listar(d: Dir): Promise<ArchivoCarpeta[]> {
  const r: ArchivoCarpeta[] = []
  for await (const [n, h] of d.entries()) {
    if (h.kind === 'file' && n.startsWith(PREFIJO) && n.endsWith('.zip')) {
      const f = await (h as FileSystemFileHandle).getFile(); r.push({ nombre: n, tamano: f.size, modificado: f.lastModified })
    }
  }
  return r.sort((a, b) => b.nombre.localeCompare(a.nombre))
}

/** Navegadores sin carpeta (celular, Firefox, Safari): se descarga el ZIP a "Descargas" */
export function descargar(nombre: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/zip' }))
  const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/** Traduce los errores del sistema de archivos a algo entendible */
export function explicarError(e: unknown): string {
  const n = (e as { name?: string })?.name ?? ''; const m = (e as Error)?.message ?? String(e)
  if (n === 'QuotaExceededError' || /quota|space|espacio/i.test(m)) return 'No hay espacio suficiente en el disco o en la carpeta de respaldos'
  if (n === 'NotFoundError') return 'La carpeta de respaldos no está disponible (¿se desconectó el disco o la memoria USB, o se borró la carpeta?)'
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'No hay permiso para escribir en la carpeta de respaldos'
  if (n === 'NoModificationAllowedError' || n === 'InvalidStateError') return 'La carpeta está bloqueada por otro programa: inténtalo de nuevo'
  if (n === 'AbortError') return 'Se canceló'
  return m
}
