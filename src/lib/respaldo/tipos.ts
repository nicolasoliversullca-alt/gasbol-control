/** Respaldo tal como lo entrega el servidor */
export interface RespaldoServidor {
  app: string; version_app: string; formato: string; creado: string; id: string; tablas: Record<string, number>
  ultimo_cambio: string | null; sha256: string; firma: string; tamano: number; datos: string; tipo?: string
}
/** manifiesto.json dentro del ZIP */
export interface Manifiesto {
  app: string; version_app: string; formato: string; id: string; creado_utc: string; creado_local: string
  tipo: TipoRespaldo; origen: 'equipo' | 'servidor'; equipo: string; tablas: Record<string, number>
  ultimo_cambio: string | null; sha256: string; firma: string; tamano: number; empresa: string
}
export type TipoRespaldo = 'manual' | 'automatico' | 'cierre' | 'descarga_servidor' | 'antes_de_restaurar'
export interface ResultadoRespaldo { archivo: string; tamano: number; ubicacion: string; fecha: Date; sha256: string; manifiesto: Manifiesto }
export interface ArchivoLeido { manifiesto: Manifiesto; datos: string; tamanoZip: number; nombre: string }
