import { leerZip } from './zip'
import type { ArchivoLeido } from './tipos'

/** Servicio de validación: huella SHA-256 */
export async function sha256(texto: string | Uint8Array): Promise<string> {
  const datos = typeof texto === 'string' ? new TextEncoder().encode(texto) : texto
  const h = await crypto.subtle.digest('SHA-256', datos as BufferSource)
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Abre el ZIP, comprueba que se pueda leer y que los datos coincidan con su huella y sus cantidades */
export async function verificarZip(bytes: Uint8Array, nombre: string): Promise<ArchivoLeido> {
  const a = await leerZip(bytes, nombre)
  const h = await sha256(a.datos)
  if (h !== a.manifiesto.sha256) throw new Error('El archivo está dañado: los datos no coinciden con su huella SHA-256')
  let d: Record<string, unknown[]>
  try { d = JSON.parse(a.datos) } catch { throw new Error('Los datos del respaldo no se pueden leer') }
  for (const [t, n] of Object.entries(a.manifiesto.tablas)) {
    if (!Array.isArray(d[t]) || d[t].length !== n) throw new Error(`La tabla ${t} del respaldo está incompleta`)
  }
  return a
}
