/** Al entrar con Internet, se guardan en el equipo las listas básicas
 *  (clientes, vehículos, productos…) para poder buscarlas sin conexión. */
import { supabase } from '../supabase'
import { guardar, leer } from './idb'
import { hayRed } from './red'

const TABLAS = ['sucursales', 'clientes', 'vehiculos', 'cilindros', 'servicios', 'precios_programa', 'catalogos', 'cuentas',
  'productos', 'proveedores', 'gasto_conceptos', 'gasto_grupos', 'personal']

export async function calentar(usuario: string, forzar = false) {
  if (!hayRed()) return
  const clave = `calentado-${usuario}`
  const ultima = await leer<number>('ajustes', clave).catch(() => undefined)
  if (!forzar && ultima && Date.now() - ultima < 6 * 3600e3) return
  for (const t of TABLAS) {
    // sin permiso o tabla inexistente: se ignora en silencio
    await supabase.from(t).select('*').limit(3000).then(() => {}, () => {})
  }
  await guardar('ajustes', Date.now(), clave).catch(() => {})
}
