import { strFromU8, strToU8, unzip, zip } from 'fflate'
import type { ArchivoLeido, Manifiesto } from './tipos'

/** Servicio de compresión: arma el ZIP sin bloquear la pantalla (usa un proceso aparte del navegador) */
export function crearZip(m: Manifiesto, datos: string, extra: Record<string, string>): Promise<Uint8Array> {
  const archivos: Record<string, Uint8Array> = {
    'manifiesto.json': strToU8(JSON.stringify(m, null, 2)),
    'datos.json': strToU8(datos),
    'LEEME.txt': strToU8(`Respaldo de ${m.empresa} · App de control\nCreado: ${m.creado_local}\nTablas: ${Object.keys(m.tablas).length} · Registros: ${Object.values(m.tablas).reduce((a, b) => a + b, 0)}\nHuella SHA-256 de datos.json: ${m.sha256}\n\nPara restaurarlo: App → Administración → Respaldos → Restaurar copia de seguridad.\nNo modifiques este archivo: la app rechaza respaldos cambiados.\n`),
  }
  for (const [n, t] of Object.entries(extra)) archivos[n] = strToU8(t)
  return new Promise((ok, mal) => zip(archivos, { level: 6, mtime: new Date() }, (e, r) => e ? mal(e) : ok(r)))
}

/** Abre un ZIP de respaldo y saca el manifiesto y los datos */
export function leerZip(bytes: Uint8Array, nombre: string): Promise<ArchivoLeido> {
  return new Promise((ok, mal) => unzip(bytes, (e, r) => {
    if (e) return mal(new Error('El archivo ZIP está dañado o no es un respaldo de la app'))
    try {
      if (!r['manifiesto.json'] || !r['datos.json']) throw new Error('El ZIP no tiene el formato de respaldo de la app')
      const manifiesto = JSON.parse(strFromU8(r['manifiesto.json'])) as Manifiesto
      if (manifiesto.app !== 'GasBol Control') throw new Error('Este ZIP no es un respaldo de la App de control')
      ok({ manifiesto, datos: strFromU8(r['datos.json']), tamanoZip: bytes.length, nombre })
    } catch (x) { mal(x) }
  }))
}
