import { supabase } from '../supabase'
import * as alm from './almacenamiento'
import { hacerRespaldo, marcarRestaurando } from './servicio'
import { verificarZip } from './validacion'
import { emitir } from './notificaciones'
import type { ArchivoLeido } from './tipos'

export interface Validacion { valido: boolean; motivo?: string; avisos?: string[]; tablas?: Record<string, number> }

/** Servicio de restauración: 1) abrir y validar el archivo; 2) respaldo del estado actual; 3) restaurar todo o nada */
export async function abrirArchivo(f: File): Promise<{ a: ArchivoLeido; v: Validacion }> {
  if (!/\.zip$/i.test(f.name)) throw new Error('Elige un archivo .zip de respaldo')
  const a = await verificarZip(new Uint8Array(await f.arrayBuffer()), f.name)
  const { data, error } = await supabase.rpc('respaldo_validar', { p_datos: a.datos, p_sha: a.manifiesto.sha256, p_firma: a.manifiesto.firma, p_formato: a.manifiesto.formato })
  if (error) throw new Error(error.message)
  return { a, v: data as Validacion }
}

async function antesDeRestaurar(titulo: string) {
  emitir({ tipo: 'progreso', titulo, paso: 'Respaldo del estado actual (por si quieres volver atrás)…', pct: 10, silencioso: false })
  await hacerRespaldo('antes_de_restaurar', false)   // en la carpeta (o Descargas) y verificado
  const s = await supabase.rpc('respaldo_servidor_ahora', { p_tipo: 'antes_de_restaurar' })
  if (s.error) throw new Error('No se pudo guardar la copia del estado actual en el servidor: ' + s.error.message)
}

async function terminar(r: { data: unknown; error: { message: string } | null }, esperado: Record<string, number> | undefined, titulo: string) {
  if (r.error) throw new Error(r.error.message + ' · Tus datos quedaron exactamente como estaban.')
  const res = r.data as { ok: boolean; tablas: Record<string, number> }
  if (esperado) for (const [t, n] of Object.entries(esperado)) if ((res.tablas?.[t] ?? 0) !== n) throw new Error(`La tabla ${t} no quedó completa`)
  emitir({ tipo: 'progreso', titulo, paso: 'Listo. Recargando la app con los datos restaurados…', pct: 100, silencioso: false })
  setTimeout(() => window.location.reload(), 1500)
}

export async function restaurarArchivo(a: ArchivoLeido) {
  const titulo = 'Restaurando copia de seguridad'
  marcarRestaurando(true)
  try {
    await antesDeRestaurar(titulo)
    emitir({ tipo: 'progreso', titulo, paso: 'Restaurando (nadie puede registrar nada mientras tanto)…', pct: 60, silencioso: false })
    const r = await supabase.rpc('restaurar_respaldo', { p_datos: a.datos, p_sha: a.manifiesto.sha256, p_firma: a.manifiesto.firma, p_formato: a.manifiesto.formato, p_confirmacion: 'RESTAURAR' })
    await terminar(r, a.manifiesto.tablas, titulo)
  } catch (e) {
    emitir({ tipo: 'error', titulo: 'No se pudo restaurar', mensaje: alm.explicarError(e), silencioso: false })
    throw e
  } finally { marcarRestaurando(false); emitir({ tipo: 'fin' }) }
}

export async function restaurarServidor(id: string, tablas?: Record<string, number>) {
  const titulo = 'Restaurando copia del servidor'
  marcarRestaurando(true)
  try {
    await antesDeRestaurar(titulo)
    emitir({ tipo: 'progreso', titulo, paso: 'Restaurando (nadie puede registrar nada mientras tanto)…', pct: 60, silencioso: false })
    const r = await supabase.rpc('restaurar_respaldo_servidor', { p_id: id, p_confirmacion: 'RESTAURAR' })
    await terminar(r, tablas, titulo)
  } catch (e) {
    emitir({ tipo: 'error', titulo: 'No se pudo restaurar', mensaje: alm.explicarError(e), silencioso: false })
    throw e
  } finally { marcarRestaurando(false); emitir({ tipo: 'fin' }) }
}
