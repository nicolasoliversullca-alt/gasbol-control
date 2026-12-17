/** Todas las llamadas de la app al servidor pasan por aquí.
 *  - Con Internet: van al servidor como siempre y se guarda una copia de lo leído.
 *  - Sin Internet: las lecturas salen de lo guardado en el equipo y los registros
 *    nuevos se guardan en la cola para enviarse solos al volver la conexión. */
import { LECTURAS } from './lecturas'
import { consultaLocal, filaGuardada, guardarRespuesta, leerRespuesta, recordarFilas } from './cache'
import { encolar, type TipoOp } from './cola'
import { describir } from './describir'
import { dispositivo, servidorFallo, servidorRespondio, usarLocal, usuarioDeToken } from './red'

// Se envían directo (las usa la propia sincronización)
const DIRECTAS = new Set(['sync_ejecutar', 'sync_ping', 'sync_marcar_revisada', 'sync_problemas'])
// Tablas con identificador que no es UUID (no se les inventa uno)
const SIN_UUID = new Set(['configuracion', 'auditoria', 'respaldos_estado', 'respaldos_clave', 'empresa', 'costos_historial', 'movimientos_inventario', 'alertas_atendidas'])
// Lo que necesita Internet sí o sí
const SOLO_CON_INTERNET_RPC = /^(respaldo|restaurar|.*clave|crear_usuario|solicitar_restablecer|descartar_solicitud|guardar_mi_fondo|restablecer_fondo|marcar_bienvenida|registrar_respaldo|generar_respaldo)/
const SOLO_CON_INTERNET_TABLA = new Set(['profiles', 'empresa', 'colores_corporativos', 'auditoria', 'solicitudes_clave'])

const TIEMPO_LECTURA = 8000
const TIEMPO_ESCRITURA = 20000

const jsonResp = (status: number, cuerpo: unknown, extra: Record<string, string> = {}) =>
  new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json', ...extra } })
const sinInternet = (msg: string) => jsonResp(503, { message: msg, code: 'SIN_INTERNET', details: null, hint: null })

function conTiempo(input: RequestInfo | URL, init: RequestInit | undefined, ms: number): Promise<Response> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  if (init?.signal) init.signal.addEventListener('abort', () => ctl.abort())
  return fetch(input, { ...init, signal: ctl.signal }).finally(() => clearTimeout(t))
}

function cabeceras(init?: RequestInit): Headers {
  return new Headers(init?.headers ?? {})
}

async function cuerpoTexto(init?: RequestInit): Promise<string> {
  const b = init?.body
  if (b == null) return ''
  if (typeof b === 'string') return b
  try { return await new Response(b as BodyInit).text() } catch { return '' }
}

export function crearFetchOffline(urlBase: string): typeof fetch {
  const origen = (() => { try { return new URL(urlBase).origin } catch { return '' } })()

  return async function fetchOffline(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const urlTexto = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    let url: URL
    try { url = new URL(urlTexto) } catch { return fetch(input, init) }
    if (url.origin !== origen) return fetch(input, init)

    const metodo = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const h = cabeceras(init)
    const usuario = usuarioDeToken(h.get('Authorization'))
    const ruta = url.pathname

    // --- inicio de sesión y archivos: solo con Internet ---
    if (ruta.startsWith('/auth/') || ruta.startsWith('/storage/')) {
      const imagenPublica = metodo === 'GET' && ruta.includes('/object/public/')
      try {
        const r = await fetch(input, init)
        servidorRespondio()
        return r
      } catch (e) {
        servidorFallo()
        // la sesión: se deja el error de red tal cual para que Supabase NO cierre la sesión guardada
        if (imagenPublica || ruta.startsWith('/auth/')) throw e
        return sinInternet('Sin Internet: las fotos y archivos se suben cuando vuelva la conexión. Guarda sin foto o inténtalo luego.')
      }
    }
    if (!ruta.startsWith('/rest/v1/')) return fetch(input, init)

    const esRpc = ruta.startsWith('/rest/v1/rpc/')
    const objeto = ruta.split('/').pop() ?? ''
    const cuerpo = await cuerpoTexto(init)
    const esLectura = metodo === 'GET' || metodo === 'HEAD' || (esRpc && (LECTURAS.has(objeto) || objeto === 'sync_problemas'))

    if (esRpc && DIRECTAS.has(objeto)) {
      try { const r = await fetch(input, init); servidorRespondio(); return r } catch (e) { servidorFallo(); throw e }
    }

    // ================= LECTURAS =================
    if (esLectura) {
      const clave = `${usuario}|${metodo}|${url.pathname}${url.search}|${cuerpo}|${h.get('Accept') ?? ''}`
      if (!usarLocal()) {
        try {
          const r = await conTiempo(input, { ...init, body: init?.body == null ? undefined : cuerpo }, TIEMPO_LECTURA)
          servidorRespondio()
          if (r.ok) {
            const texto = await r.clone().text()
            const hs: Record<string, string> = {}
            r.headers.forEach((v, k) => { if (/content-(type|range)/i.test(k)) hs[k] = v })
            void guardarRespuesta(clave, usuario, { status: r.status, headers: hs, body: texto })
            if (!esRpc) { try { void recordarFilas(usuario, objeto, JSON.parse(texto)) } catch { /* sin JSON */ } }
          }
          return r
        } catch {
          servidorFallo()
        }
      }
      // sin servidor → lo guardado
      const g = await leerRespuesta(clave)
      if (g) return new Response(g.body, { status: g.status, headers: { ...g.headers, 'x-gasbol-offline': new Date(g.ts).toISOString() } })
      if (!esRpc && metodo === 'GET') {
        const filas = await consultaLocal(usuario, url).catch(() => null)
        if (filas) {
          const unico = (h.get('Accept') ?? '').includes('vnd.pgrst.object')
          if (unico) return filas.length === 1 ? jsonResp(200, filas[0]) : jsonResp(406, { message: 'Sin Internet: no está guardado en este equipo', code: 'PGRST116' })
          return jsonResp(200, filas, { 'x-gasbol-offline': 'local' })
        }
      }
      return sinInternet('Sin Internet: esta información todavía no está guardada en este equipo. Ábrela una vez con conexión para tenerla disponible.')
    }

    // ================= REGISTROS (escrituras) =================
    if (metodo === 'DELETE') {
      if (usarLocal()) return sinInternet('Sin Internet: borrar necesita conexión.')
      try { const r = await fetch(input, init); servidorRespondio(); return r } catch { servidorFallo(); return sinInternet('Sin Internet: borrar necesita conexión.') }
    }
    if ((esRpc && SOLO_CON_INTERNET_RPC.test(objeto)) || (!esRpc && SOLO_CON_INTERNET_TABLA.has(objeto))) {
      if (usarLocal()) return sinInternet('Sin Internet: esta acción (contraseñas, usuarios, respaldos o identidad) necesita conexión.')
      try { const r = await fetch(input, init); servidorRespondio(); return r } catch { servidorFallo(); return sinInternet('Sin Internet: esta acción necesita conexión.') }
    }

    // Preparar la operación (con UUID propio para que nunca se duplique)
    let datos: unknown = null
    try { datos = cuerpo ? JSON.parse(cuerpo) : null } catch { datos = null }
    const prefer = h.get('Prefer') ?? ''
    let tipo: TipoOp
    let args: Record<string, unknown>
    if (esRpc) {
      tipo = 'rpc'; args = { fn: objeto, args: datos ?? {} }
    } else if (metodo === 'POST') {
      const filas = (Array.isArray(datos) ? datos : [datos]).filter(Boolean) as Record<string, unknown>[]
      if (!SIN_UUID.has(objeto)) for (const f of filas) if (f.id == null) f.id = crypto.randomUUID()
      datos = Array.isArray(datos) ? filas : filas[0]
      const upsert = prefer.includes('resolution=merge-duplicates')
      tipo = upsert ? 'upsert' : 'insert'
      args = { tabla: objeto, filas, ...(upsert ? { conflicto: url.searchParams.get('on_conflict') ?? 'id' } : {}) }
    } else if (metodo === 'PATCH') {
      const filtros: Record<string, string> = {}
      for (const [k, v] of url.searchParams) {
        if (['select', 'columns'].includes(k)) continue
        if (!v.startsWith('eq.')) return sinInternet('Sin Internet: este cambio necesita conexión.')
        filtros[k] = v.slice(3)
      }
      const cambios = (datos ?? {}) as Record<string, unknown>
      // valor que tenía el dato cuando se cambió (para detectar si otro lo cambió)
      let antes: Record<string, unknown> | null = null
      if (filtros.id) {
        const fila = await filaGuardada(usuario, objeto, filtros.id).catch(() => undefined)
        if (fila) antes = Object.fromEntries(Object.keys(cambios).filter((k) => k in fila).map((k) => [k, fila[k]]))
      }
      tipo = 'patch'; args = { tabla: objeto, filtros, cambios, antes }
    } else {
      return fetch(input, init)
    }
    const nuevoCuerpo = tipo === 'insert' || tipo === 'upsert' ? JSON.stringify(datos) : cuerpo

    const respuestaSimulada = (opId: string) => {
      window.dispatchEvent(new CustomEvent('gasbol:guardado-local', { detail: opId }))
      // lo registrado sin Internet también se ve en las búsquedas de este equipo (marcado como pendiente)
      if (tipo === 'insert' || tipo === 'upsert') void recordarFilas(usuario, objeto, args.filas)
      if (tipo === 'patch' && (args.filtros as Record<string, string>).id) void recordarFilas(usuario, objeto, { ...(args.cambios as object), id: (args.filtros as Record<string, string>).id })
      const representacion = prefer.includes('return=representation')
      const unico = (h.get('Accept') ?? '').includes('vnd.pgrst.object')
      if (tipo === 'rpc') {
        const valor = objeto === 'crear_orden' ? `pendiente-${opId}` : null
        return jsonResp(200, valor, { 'x-gasbol-pendiente': opId })
      }
      if (tipo === 'patch') {
        const fila = { ...(args.filtros as object), ...(args.cambios as object) }
        return representacion ? jsonResp(200, unico ? fila : [fila], { 'x-gasbol-pendiente': opId }) : new Response(null, { status: 204, headers: { 'x-gasbol-pendiente': opId } })
      }
      const filas = args.filas as unknown[]
      return representacion ? jsonResp(201, unico ? filas[0] : filas, { 'x-gasbol-pendiente': opId }) : new Response(null, { status: 201, headers: { 'x-gasbol-pendiente': opId } })
    }
    const meterEnCola = async (estado: 'pendiente' | 'dudosa') => {
      const op = await encolar({
        id: crypto.randomUUID(), usuario, dispositivo: dispositivo(), creado: new Date().toISOString(),
        tipo, objeto, args, descripcion: describir(tipo, objeto, args), estado,
      })
      return op.id
    }

    if (usarLocal()) {
      if (usuario === 'anon') return sinInternet('Sin Internet: inicia sesión con conexión.')
      return respuestaSimulada(await meterEnCola('pendiente'))
    }
    try {
      const r = await conTiempo(input, { ...init, body: nuevoCuerpo }, TIEMPO_ESCRITURA)
      servidorRespondio()
      if (r.ok && !esRpc && metodo !== 'GET') {
        try { const t = await r.clone().text(); if (t) void recordarFilas(usuario, objeto, JSON.parse(t)) } catch { /* nada */ }
      }
      return r
    } catch {
      servidorFallo()
      // Se cortó en pleno envío. Altas y cambios se pueden reenviar sin duplicar
      // (llevan su propio identificador / valor anterior). Las funciones no: quedan
      // "por revisar" para que una persona confirme antes de reenviarlas.
      if (tipo === 'rpc') {
        await meterEnCola('dudosa')
        return sinInternet('Se cortó la conexión y no se sabe si llegó al servidor. Quedó en "Pendientes" para revisar; no lo repitas todavía.')
      }
      return respuestaSimulada(await meterEnCola('pendiente'))
    }
  }
}
