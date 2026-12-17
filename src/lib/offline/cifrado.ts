/** Cifrado de lo que se guarda en el equipo (AES-GCM).
 *  La clave se crea en este equipo y NO se puede exportar: aunque alguien copie
 *  la base del navegador, los datos quedan cifrados. */
import { guardar, leer } from './idb'

let clave: Promise<CryptoKey | null> | null = null

function obtenerClave(): Promise<CryptoKey | null> {
  if (clave) return clave
  clave = (async () => {
    if (!globalThis.crypto?.subtle) return null
    const k = await leer<CryptoKey>('ajustes', 'clave-cifrado').catch(() => undefined)
    if (k) return k
    const nueva = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    await guardar('ajustes', nueva, 'clave-cifrado')
    return nueva
  })().catch(() => null)
  return clave
}

export interface Cifrado { iv: Uint8Array; d: ArrayBuffer }
const enc = new TextEncoder(), dec = new TextDecoder()

export async function cifrar(valor: unknown): Promise<Cifrado | string> {
  const texto = JSON.stringify(valor)
  const k = await obtenerClave()
  if (!k) return texto // navegador sin cifrado: se guarda tal cual
  const iv = crypto.getRandomValues(new Uint8Array(12))
  return { iv, d: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(texto)) }
}

export async function descifrar<T = unknown>(c: Cifrado | string | undefined | null): Promise<T | undefined> {
  if (c == null) return undefined
  if (typeof c === 'string') return JSON.parse(c) as T
  const k = await obtenerClave()
  if (!k) return undefined
  try {
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: c.iv as Uint8Array<ArrayBuffer> }, k, c.d as BufferSource))) as T
  } catch {
    return undefined // dato dañado o de otra clave: se ignora
  }
}
