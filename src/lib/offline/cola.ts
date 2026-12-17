/** Cola de operaciones hechas sin Internet (se guardan cifradas en el equipo) */
import { borrar, guardar, todos } from './idb'
import { cifrar, descifrar, type Cifrado } from './cifrado'
import { avisar } from './red'

export type TipoOp = 'rpc' | 'insert' | 'upsert' | 'patch'
export type EstadoOp =
  | 'pendiente'   // guardada en el equipo, falta enviarla
  | 'enviando'
  | 'aplicado'    // el servidor la recibió y la aplicó
  | 'rechazado'   // el servidor la recibió pero no cumple una regla
  | 'conflicto'   // otra persona cambió el mismo dato
  | 'error'       // problema pasajero: se reintenta sola
  | 'dudosa'      // se cortó Internet en pleno envío: revisar antes de reenviar
  | 'revisada'    // alguien la revisó (rechazo/conflicto/duda); no se borra
  | 'descartada'

export interface Operacion {
  id: string
  usuario: string
  dispositivo: string
  creado: string          // hora del equipo
  tipo: TipoOp
  objeto: string          // función o tabla
  args: Record<string, unknown>
  descripcion: string
  estado: EstadoOp
  intentos: number
  error?: string | null
  resultado?: unknown
  sincronizado?: string | null
  version: number         // sube con cada cambio de estado
}
interface Guardada extends Omit<Operacion, 'args' | 'resultado' | 'descripcion' | 'error'> { a: Cifrado | string; r?: Cifrado | string; t?: Cifrado | string }

let ultimaEncolada = 0
export const huboPendienteReciente = (ms = 5000) => Date.now() - ultimaEncolada < ms

export async function encolar(op: Omit<Operacion, 'estado' | 'intentos' | 'version'> & { estado?: EstadoOp }): Promise<Operacion> {
  const completa: Operacion = { estado: 'pendiente', intentos: 0, version: 1, ...op }
  await escribir(completa)
  ultimaEncolada = Date.now()
  window.dispatchEvent(new CustomEvent('gasbol:pendiente', { detail: completa }))
  avisar()
  return completa
}

async function escribir(op: Operacion) {
  // todo lo que puede llevar datos de clientes va cifrado (también la descripción y el error)
  const { args, resultado, descripcion, error, ...resto } = op
  const g: Guardada = { ...resto, a: await cifrar(args), t: await cifrar({ descripcion, error: error ?? null }), ...(resultado !== undefined ? { r: await cifrar(resultado) } : {}) }
  await guardar('cola', g)
}

export async function actualizar(id: string, cambios: Partial<Operacion>) {
  const op = (await listar()).find((o) => o.id === id)
  if (!op) return
  await escribir({ ...op, ...cambios, version: op.version + 1 })
  avisar()
}

export async function listar(usuario?: string): Promise<Operacion[]> {
  const gs = await todos<Guardada>('cola').catch(() => [] as Guardada[])
  const ops = await Promise.all(gs.map(async ({ a, r, t, ...g }) => {
    const txt = t ? await descifrar<{ descripcion: string; error: string | null }>(t) : undefined
    return { ...g, descripcion: txt?.descripcion ?? '', error: txt?.error ?? null,
      args: (await descifrar<Record<string, unknown>>(a)) ?? {}, resultado: r ? await descifrar(r) : undefined } as Operacion
  }))
  return ops.filter((o) => !usuario || o.usuario === usuario).sort((x, y) => x.creado.localeCompare(y.creado))
}

/** Lo aplicado hace más de 30 días ya está en el servidor: se limpia del equipo */
export async function limpiarHistorial() {
  const limite = Date.now() - 30 * 864e5
  for (const o of await listar()) {
    if ((o.estado === 'aplicado' || o.estado === 'descartada' || o.estado === 'revisada') && new Date(o.sincronizado ?? o.creado).getTime() < limite) await borrar('cola', o.id)
  }
}

export const PENDIENTES: EstadoOp[] = ['pendiente', 'enviando', 'error']
export const CON_PROBLEMA: EstadoOp[] = ['rechazado', 'conflicto', 'dudosa']
