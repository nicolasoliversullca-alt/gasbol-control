import { supabase } from '../supabase'
import { identidadActual } from '../identidad'
import * as alm from './almacenamiento'
import * as idb from './idb'
import { crearZip } from './zip'
import { sha256, verificarZip } from './validacion'
import { emitir } from './notificaciones'
import type { Manifiesto, RespaldoServidor, ResultadoRespaldo, TipoRespaldo } from './tipos'

/** Servicio de generación de respaldos: pide la foto de los datos al servidor, arma el ZIP, lo guarda y lo verifica */
export const MAX_RESPALDOS = 30
export interface UltimoLocal { fecha: string; dia: string; archivo: string; sha256: string; ultimo_cambio: string | null; carpeta: string }

const dosD = (n: number) => String(n).padStart(2, '0')
export const diaLocal = (f = new Date()) => `${f.getFullYear()}-${dosD(f.getMonth() + 1)}-${dosD(f.getDate())}`
export const horaLocal = (f = new Date()) => `${dosD(f.getHours())}${dosD(f.getMinutes())}${dosD(f.getSeconds())}`
/** GasBol_Respaldo_2026-12-08_213000.zip (copias bajadas del servidor: ..._S-1a2b3c4d.zip) */
export const nombreArchivo = (f: Date, idServidor?: string) => `${alm.PREFIJO}${diaLocal(f)}_${horaLocal(f)}${idServidor ? '_S-' + idServidor.slice(0, 8) : ''}.zip`

let enCurso: Promise<ResultadoRespaldo> | null = null
let restaurando = false
export const estaTrabajando = () => !!enCurso
export const marcarRestaurando = (v: boolean) => { restaurando = v }

async function registrar(p: Record<string, unknown>) {
  try { await supabase.rpc('registrar_respaldo', { p: { equipo: idb.equipo(), ...p } }) } catch { /* el historial no debe frenar nada */ }
}

/** Arma, guarda y verifica un ZIP a partir de un respaldo del servidor */
async function guardarRespaldo(r: RespaldoServidor, tipo: TipoRespaldo, origen: 'equipo' | 'servidor', silencioso: boolean, titulo: string): Promise<ResultadoRespaldo> {
  const paso = (p: string, pct: number) => emitir({ tipo: 'progreso', titulo, paso: p, pct, silencioso })
  paso('Comprobando los datos recibidos…', 30)
  if ((await sha256(r.datos)) !== r.sha256) throw new Error('Los datos llegaron incompletos desde el servidor: inténtalo de nuevo')
  const fecha = origen === 'servidor' ? new Date(r.creado) : new Date()
  const m: Manifiesto = {
    app: r.app, version_app: r.version_app, formato: r.formato, id: r.id, creado_utc: new Date(r.creado).toISOString(),
    creado_local: fecha.toLocaleString('es-BO'), tipo, origen, equipo: idb.equipo(), tablas: r.tablas, ultimo_cambio: r.ultimo_cambio,
    sha256: r.sha256, firma: r.firma, tamano: r.tamano, empresa: identidadActual.empresa.nombre,
  }
  paso('Comprimiendo en ZIP…', 50)
  const config = JSON.stringify({ empresa: identidadActual.empresa, colores: identidadActual.colores }, null, 2)
  const bytes = await crearZip(m, r.datos, { 'configuracion.json': config })
  const archivo = nombreArchivo(fecha, origen === 'servidor' ? r.id : undefined)
  const dir = await alm.carpetaGuardada()
  let ubicacion: string
  if (dir && (await alm.estadoPermiso(dir)) === 'granted') {
    paso('Guardando en la carpeta…', 70)
    await alm.guardarArchivo(dir, archivo, bytes)
    paso('Verificando el archivo guardado…', 85)
    try {
      const leido = await alm.leerArchivo(dir, archivo)
      if ((await sha256(leido)) !== (await sha256(bytes))) throw new Error('El archivo guardado no es igual al generado')
      await verificarZip(leido, archivo)
    } catch (e) { try { await alm.borrarArchivo(dir, archivo) } catch { /* nada */ } ; throw new Error('El ZIP quedó dañado al guardarse: ' + alm.explicarError(e)) }
    ubicacion = `Carpeta "${dir.name}"`
    paso('Aplicando la regla de los últimos 30…', 95)
    await aplicarRetencion(dir)
  } else if (!silencioso) {
    await verificarZip(bytes, archivo)
    alm.descargar(archivo, bytes)
    ubicacion = 'Descargas del navegador'
  } else {
    throw new Error('No hay una carpeta de respaldos con permiso en esta computadora')
  }
  return { archivo, tamano: bytes.length, ubicacion, fecha: new Date(), sha256: await sha256(bytes), manifiesto: m }
}

/** Servicio de retención: deja los 30 respaldos más nuevos; nunca toca otros archivos ni los que se están restaurando */
export async function aplicarRetencion(dir: NonNullable<Awaited<ReturnType<typeof alm.carpetaGuardada>>>) {
  if (restaurando) return
  try {
    const l = await alm.listar(dir)
    for (const f of l.slice(MAX_RESPALDOS)) await alm.borrarArchivo(dir, f.nombre)
  } catch (e) {
    emitir({ tipo: 'error', titulo: 'Limpieza de respaldos', mensaje: 'No se pudieron borrar los respaldos más antiguos: ' + alm.explicarError(e), silencioso: true })
  }
}

/** Respaldo ahora (manual, automático, de cierre o antes de restaurar). Nunca corren dos a la vez. */
export function hacerRespaldo(tipo: TipoRespaldo, silencioso = false): Promise<ResultadoRespaldo> {
  if (enCurso) return enCurso
  const titulo = tipo === 'antes_de_restaurar' ? 'Respaldo del estado actual' : 'Respaldo'
  enCurso = (async () => {
    try {
      emitir({ tipo: 'progreso', titulo, paso: 'Pidiendo una foto consistente de todos los datos…', pct: 10, silencioso })
      const { data, error } = await supabase.rpc('generar_respaldo')
      if (error) throw new Error(error.message)
      const res = await guardarRespaldo(data as RespaldoServidor, tipo, 'equipo', silencioso, titulo)
      const u: UltimoLocal = { fecha: res.fecha.toISOString(), dia: diaLocal(res.fecha), archivo: res.archivo, sha256: res.sha256, ultimo_cambio: res.manifiesto.ultimo_cambio, carpeta: res.ubicacion }
      await idb.guardar('ultimo', u)
      await registrar({ tipo, estado: 'exitoso', archivo: res.archivo, tamano: res.tamano, ubicacion: res.ubicacion, sha256: res.sha256, respaldo_id: res.manifiesto.id })
      emitir({ tipo: 'exito', titulo: 'Respaldo realizado correctamente', detalle: { fecha: res.fecha, ubicacion: res.ubicacion, archivo: res.archivo, tamano: res.tamano }, silencioso })
      return res
    } catch (e) {
      const m = alm.explicarError(e)
      await registrar({ tipo, estado: 'fallido', mensaje: m })
      emitir({ tipo: 'error', titulo: 'No se pudo completar el respaldo', mensaje: m, silencioso, reintentar: () => { hacerRespaldo(tipo, false) } })
      throw new Error(m)
    } finally { enCurso = null; emitir({ tipo: 'fin' }); emitir({ tipo: 'estado' }) }
  })()
  return enCurso
}

/** Baja a la carpeta las copias nocturnas del servidor que todavía no están */
export async function bajarCopiasServidor(silencioso = true): Promise<number> {
  const dir = await alm.carpetaGuardada()
  if (!dir || (await alm.estadoPermiso(dir)) !== 'granted') return 0
  const { data, error } = await supabase.rpc('respaldos_servidor_lista')
  if (error) throw new Error(error.message)
  const lista = (data as { id: string; creado: string; tipo: string }[]) ?? []
  const nombres = (await alm.listar(dir)).map((f) => f.nombre)
  const masViejo = nombres.length >= MAX_RESPALDOS ? nombres[MAX_RESPALDOS - 1] : ''
  let n = 0
  for (const c of lista.filter((x) => x.tipo === 'nocturno')) {
    const nom = nombreArchivo(new Date(c.creado), c.id)
    if (nombres.some((x) => x.includes('_S-' + c.id.slice(0, 8))) || (masViejo && nom < masViejo)) continue
    try {
      const r = await supabase.rpc('respaldo_servidor_obtener', { p_id: c.id })
      if (r.error) throw new Error(r.error.message)
      const res = await guardarRespaldo(r.data as RespaldoServidor, 'descarga_servidor', 'servidor', silencioso, 'Copia nocturna del servidor')
      await registrar({ tipo: 'descarga_servidor', estado: 'exitoso', archivo: res.archivo, tamano: res.tamano, ubicacion: res.ubicacion, sha256: res.sha256, respaldo_id: c.id })
      n++
    } catch (e) {
      await registrar({ tipo: 'descarga_servidor', estado: 'fallido', mensaje: alm.explicarError(e), respaldo_id: c.id })
    }
  }
  if (n) emitir({ tipo: 'estado' })
  return n
}

/** ¿Hay un respaldo válido de hoy (fecha local) y sin cambios después? */
export async function respaldoDeHoyAlDia(ultimoCambioServidor: string | null): Promise<{ ok: boolean; motivo: string }> {
  const u = await idb.leer<UltimoLocal>('ultimo')
  if (!u || u.dia !== diaLocal()) return { ok: false, motivo: 'Todavía no hay respaldo de hoy en esta computadora' }
  if (ultimoCambioServidor && u.ultimo_cambio !== ultimoCambioServidor && new Date(ultimoCambioServidor) > new Date(u.fecha)) return { ok: false, motivo: 'Hubo cambios después del último respaldo de hoy' }
  return { ok: true, motivo: '' }
}

/** Comprueba que el último ZIP siga en la carpeta y esté sano */
export async function verificarUltimo(): Promise<boolean> {
  const u = await idb.leer<UltimoLocal>('ultimo'); const dir = await alm.carpetaGuardada()
  if (!u || !dir || (await alm.estadoPermiso(dir)) !== 'granted') return false
  try { const b = await alm.leerArchivo(dir, u.archivo); return (await sha256(b)) === u.sha256 } catch { return false }
}
