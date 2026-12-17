import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { fechaHora, mensajeError } from '../../lib/formato'
import * as alm from '../../lib/respaldo/almacenamiento'
import * as idb from '../../lib/respaldo/idb'
import { escuchar, tamanoLegible } from '../../lib/respaldo/notificaciones'
import { MAX_RESPALDOS, bajarCopiasServidor, hacerRespaldo, type UltimoLocal } from '../../lib/respaldo/servicio'
import { estado as estadoProg, revisarAhora, type EstadoProgramador } from '../../lib/respaldo/programador'
import { abrirArchivo, restaurarArchivo, restaurarServidor, type Validacion } from '../../lib/respaldo/restauracion'
import { verificarZip } from '../../lib/respaldo/validacion'
import type { ArchivoLeido } from '../../lib/respaldo/tipos'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'

type Pestana = 'estado' | 'historial' | 'carpeta' | 'servidor' | 'restaurar'
interface Hist { id: string; fecha: string; tipo: string; estado: string; archivo: string | null; tamano: number | null; ubicacion: string | null; equipo: string | null; mensaje: string | null }
interface Resumen { ultimo_cambio: string | null; nocturno_activo: boolean; nocturno_mensaje: string | null; servidor: number; ultimo_servidor: string | null }
interface CopiaServidor { id: string; creado: string; tipo: string; tamano: number; tablas: Record<string, number> }
const TIPO: Record<string, string> = { manual: 'Manual', automatico: 'Automático', cierre: 'Al cerrar', servidor: 'Nocturno (servidor)', descarga_servidor: 'Copia del servidor bajada', antes_de_restaurar: 'Antes de restaurar', restauracion: 'Restauración', nocturno: 'Nocturno' }
const EST: Record<string, [string, string]> = { exitoso: ['Exitoso', 'verde'], fallido: ['Fallido', 'rojo'], omitido: ['Sin cambios', ''] }
const ESTADO_PROG: Record<EstadoProgramador, string> = {
  activo: 'Activo en esta computadora: respaldo cada 24 h, al abrir y antes de cerrar',
  sin_carpeta: 'Falta elegir la carpeta de respaldos en esta computadora',
  sin_permiso: 'El navegador necesita tu permiso para volver a usar la carpeta',
  sin_soporte: 'Este navegador no permite guardar en una carpeta (usa Chrome o Edge en una computadora). Los respaldos manuales se descargan.',
}

export default function Respaldos() {
  const [p, setP] = useState<Pestana>('estado')
  const [msg, setMsg] = useState<{ t: 'ok' | 'error' | 'info'; m: string } | null>(null)
  const [prog, setProg] = useState<EstadoProgramador>('sin_carpeta')
  const [carpeta, setCarpeta] = useState<string | null>(null)
  const [ultimo, setUltimo] = useState<UltimoLocal | null>(null)
  const [archivos, setArchivos] = useState<alm.ArchivoCarpeta[]>([])
  const [hist, setHist] = useState<Hist[]>([])
  const [res, setRes] = useState<Resumen | null>(null)
  const [servidor, setServidor] = useState<CopiaServidor[]>([])
  const [pregCrear, setPregCrear] = useState<Awaited<ReturnType<typeof alm.elegirCarpeta>> | null>(null)
  const [elegido, setElegido] = useState<{ a: ArchivoLeido; v: Validacion } | null>(null)
  const [confirmar, setConfirmar] = useState<{ tipo: 'archivo' } | { tipo: 'servidor'; c: CopiaServidor } | null>(null)
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const err = (e: unknown) => setMsg({ t: 'error', m: alm.explicarError(e) || mensajeError(e) })

  const cargar = useCallback(async () => {
    const e = await estadoProg(); setProg(e)
    const d = await alm.carpetaGuardada(); setCarpeta(d?.name ?? null)
    setUltimo((await idb.leer<UltimoLocal>('ultimo')) ?? null)
    if (d && e === 'activo') { try { setArchivos(await alm.listar(d)) } catch (x) { setArchivos([]); err(x) } } else setArchivos([])
    const [h, r, s] = await Promise.all([
      supabase.from('respaldos_historial').select('*').order('fecha', { ascending: false }).limit(200),
      supabase.rpc('respaldos_resumen'), supabase.rpc('respaldos_servidor_lista'),
    ])
    setHist((h.data as Hist[]) ?? []); setRes((r.data as Resumen) ?? null); setServidor((s.data as CopiaServidor[]) ?? [])
  }, [])
  useEffect(() => { cargar(); return escuchar((e) => { if (e.tipo === 'estado' || e.tipo === 'fin') cargar() }) }, [cargar])

  async function elegir() {
    setMsg(null)
    try {
      const d = await alm.elegirCarpeta()
      setPregCrear(d)
    } catch (e) { if ((e as { name?: string }).name !== 'AbortError') err(e) }
  }
  async function usarCarpeta(sub: boolean) {
    const d = pregCrear!; setPregCrear(null)
    try {
      const final = sub ? await alm.crearSubcarpeta(d) : d
      setMsg({ t: 'ok', m: `Los respaldos se guardarán en la carpeta "${final.name}". La app lo recordará en esta computadora.` })
      await cargar(); revisarAhora()
    } catch (e) { err(e) }
  }
  async function permitir() {
    const d = await alm.carpetaGuardada(); if (!d) return
    if (await alm.pedirPermiso(d)) { setMsg({ t: 'ok', m: 'Listo: la app puede volver a guardar en la carpeta.' }); await cargar(); revisarAhora() }
    else setMsg({ t: 'error', m: 'No se dio el permiso. Sin él, los respaldos automáticos no se pueden guardar en la carpeta.' })
  }
  async function ahora() { setMsg(null); try { await hacerRespaldo('manual', false) } catch { /* el aviso ya se mostró */ } }
  async function bajar() {
    setOcupado(true)
    try { const n = await bajarCopiasServidor(false); setMsg({ t: 'ok', m: n ? `Se guardaron ${n} copia(s) del servidor en la carpeta.` : 'La carpeta ya tiene todas las copias nocturnas del servidor.' }) }
    catch (e) { err(e) } finally { setOcupado(false); cargar() }
  }
  async function elegirArchivo(f: File | undefined) {
    if (!f) return
    setMsg(null); setElegido(null); setOcupado(true)
    try {
      const r = await abrirArchivo(f)
      if (!r.v.valido) setMsg({ t: 'error', m: r.v.motivo ?? 'El respaldo no es válido' })
      setElegido(r)
    } catch (e) { err(e) } finally { setOcupado(false) }
  }
  async function verificarArchivo(n: string) {
    const d = await alm.carpetaGuardada(); if (!d) return
    try { await verificarZip(await alm.leerArchivo(d, n), n); setMsg({ t: 'ok', m: `${n}: el archivo está sano (la huella SHA-256 coincide).` }) } catch (e) { err(e) }
  }
  async function bajarArchivo(n: string) {
    const d = await alm.carpetaGuardada(); if (!d) return
    try { alm.descargar(n, await alm.leerArchivo(d, n)) } catch (e) { err(e) }
  }
  async function hacerRestaurar() {
    const c = confirmar!; setConfirmar(null); setTexto('')
    try {
      if (c.tipo === 'archivo') await restaurarArchivo(elegido!.a)
      else await restaurarServidor(c.c.id, c.c.tablas)
    } catch { /* el aviso ya se mostró */ }
  }

  const exitosos = hist.filter((h) => h.estado === 'exitoso' && h.tipo !== 'restauracion')
  const ultOp = hist[0]
  const registros = (t: Record<string, number>) => Object.values(t).reduce((a, b) => a + b, 0)

  return (
    <>
      <div className="encabezado">
        <div><h1>Respaldos</h1><p>Configuración de copias de seguridad: respaldo automático, historial y restauración</p></div>
        <div className="acciones" style={{ marginTop: 0 }}>
          <button onClick={ahora}>Realizar respaldo ahora</button>
          <button className="sec" onClick={() => setP('historial')}>Ver historial de respaldos</button>
          <button className="sec" onClick={() => setP('restaurar')}>Restaurar copia de seguridad</button>
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {prog === 'sin_permiso' && <Aviso tipo="info">El navegador pide permiso otra vez para usar la carpeta "{carpeta}". <button className="chico" style={{ marginLeft: 8 }} onClick={permitir}>Permitir</button></Aviso>}

      <div className="pestanas">
        {([['estado', 'Estado y carpeta'], ['carpeta', `Archivos en la carpeta (${archivos.length})`], ['servidor', `Copias del servidor (${servidor.length})`], ['historial', 'Historial'], ['restaurar', 'Restaurar']] as [Pestana, string][])
          .map(([k, t]) => <button key={k} className={p === k ? 'activa' : ''} onClick={() => setP(k)}>{t}</button>)}
      </div>

      {p === 'estado' && (
        <>
          <div className="tarjeta">
            <h2>Estado</h2>
            <div className="estado-respaldo">
              <div><span>Respaldo automático en esta computadora</span><strong style={{ color: prog === 'activo' ? 'var(--verde)' : 'var(--amarillo)' }}>{prog === 'activo' ? 'Activo' : 'Pendiente'}</strong><span>{ESTADO_PROG[prog]}</span></div>
              <div><span>Copia nocturna en el servidor (23:00)</span><strong style={{ color: res?.nocturno_activo ? 'var(--verde)' : 'var(--peligro)' }}>{res?.nocturno_activo ? 'Activa' : 'No activa'}</strong><span>{res?.nocturno_mensaje}</span></div>
              <div><span>Carpeta de destino</span><strong>{carpeta ?? 'Sin elegir'}</strong><span>{carpeta ? 'Se recuerda en esta computadora' : 'Elige una carpeta que no se borre (ej.: Documentos o un disco externo)'}</span></div>
              <div><span>Último respaldo en esta computadora</span><strong>{ultimo ? fechaHora(ultimo.fecha) : 'Ninguno todavía'}</strong><span style={{ wordBreak: 'break-all' }}>{ultimo?.archivo}</span></div>
              <div><span>Última operación</span><strong>{ultOp ? <span className={'chip ' + EST[ultOp.estado][1]}>{EST[ultOp.estado][0]}</span> : '—'}</strong><span>{ultOp ? `${TIPO[ultOp.tipo] ?? ultOp.tipo} · ${fechaHora(ultOp.fecha)}` : ''}{ultOp?.mensaje ? ` · ${ultOp.mensaje}` : ''}</span></div>
              <div><span>Respaldos guardados</span><strong>{archivos.length} en la carpeta · {res?.servidor ?? 0} en el servidor</strong><span>Se conservan los últimos {MAX_RESPALDOS} en cada lugar</span></div>
            </div>
            <div className="acciones">
              {alm.soportaCarpeta() && <button className="sec" onClick={elegir}>{carpeta ? 'Cambiar carpeta' : 'Seleccionar carpeta'}</button>}
              {prog === 'activo' && <button className="sec" disabled={ocupado} onClick={bajar}>Bajar copias del servidor a la carpeta</button>}
            </div>
          </div>
          <div className="tarjeta">
            <h2>Cómo funciona</h2>
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
              <li><strong>Todas las noches a las 23:00</strong> el servidor guarda una copia completa, aunque nadie tenga la app abierta (si no hubo cambios, no repite).</li>
              <li><strong>En la computadora del socio</strong> (Chrome o Edge): al abrir la app se bajan a la carpeta las copias nocturnas que falten y, si pasaron 24 horas, se hace un respaldo en segundo plano, sin interrumpir el trabajo.</li>
              <li><strong>Al cerrar</strong> la pestaña sin un respaldo al día de hoy, la app empieza uno y el navegador pregunta "¿Salir del sitio?": elige quedarte hasta que termine.</li>
              <li>Cada respaldo es un ZIP con todos los datos (incluidas las relaciones y los números internos), su huella <strong>SHA-256</strong> y una firma: la app rechaza archivos dañados o modificados.</li>
              <li>No se guardan contraseñas. Las fotos de comprobantes y los logos siguen en Supabase (nunca se borran); el respaldo guarda dónde están.</li>
            </ul>
          </div>
        </>
      )}

      {p === 'carpeta' && (
        <div className="tarjeta">
          {prog !== 'activo' ? <p className="ayuda">{ESTADO_PROG[prog]}</p> : (
            <div className="tabla-env"><table>
              <thead><tr><th>Archivo</th><th className="num">Tamaño</th><th>Guardado</th><th></th></tr></thead>
              <tbody>{archivos.length === 0 ? <tr><td colSpan={4} className="vacio">Todavía no hay respaldos en la carpeta "{carpeta}".</td></tr> : archivos.map((f) => (
                <tr key={f.nombre}><td style={{ wordBreak: 'break-all' }}>{f.nombre}{f.nombre.includes('_S-') && <> <span className="chip">del servidor</span></>}</td><td className="num">{tamanoLegible(f.tamano)}</td><td>{fechaHora(new Date(f.modificado).toISOString())}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}><button className="sec chico" onClick={() => verificarArchivo(f.nombre)}>Verificar</button>{' '}<button className="sec chico" onClick={() => bajarArchivo(f.nombre)}>Descargar copia</button></td></tr>
              ))}</tbody>
            </table></div>
          )}
          <p className="ayuda">Los archivos están en la carpeta "{carpeta ?? '—'}" de esta computadora; puedes abrirla desde el explorador de archivos (el navegador no puede abrirla por ti). Se conservan los {MAX_RESPALDOS} más nuevos.</p>
        </div>
      )}

      {p === 'servidor' && (
        <div className="tarjeta">
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha</th><th>Tipo</th><th className="num">Registros</th><th className="num">Tamaño</th><th></th></tr></thead>
            <tbody>{servidor.length === 0 ? <tr><td colSpan={5} className="vacio">Todavía no hay copias en el servidor.</td></tr> : servidor.map((c) => (
              <tr key={c.id}><td>{fechaHora(c.creado)}</td><td>{TIPO[c.tipo] ?? c.tipo}</td><td className="num">{registros(c.tablas).toLocaleString('es-BO')}</td><td className="num">{tamanoLegible(c.tamano)}</td>
                <td style={{ textAlign: 'right' }}><button className="sec chico" onClick={() => setConfirmar({ tipo: 'servidor', c })}>Restaurar</button></td></tr>
            ))}</tbody>
          </table></div>
          <div className="acciones">
            <button className="sec" disabled={ocupado} onClick={async () => { setOcupado(true); const r = await supabase.rpc('respaldo_servidor_ahora', { p_tipo: 'manual' }); setOcupado(false); if (r.error) err(r.error); else { setMsg({ t: 'ok', m: 'Copia guardada en el servidor.' }); cargar() } }}>Guardar una copia en el servidor ahora</button>
            {prog === 'activo' && <button className="sec" disabled={ocupado} onClick={bajar}>Bajar las copias nocturnas a la carpeta</button>}
          </div>
          <p className="ayuda">El servidor conserva las {MAX_RESPALDOS} copias más nuevas. Si en Supabase no está activado "Cron", la copia nocturna no corre: revísalo en la pestaña Estado.</p>
        </div>
      )}

      {p === 'historial' && (
        <div className="tarjeta">
          <div className="tabla-env"><table>
            <thead><tr><th>Fecha y hora</th><th>Tipo</th><th>Estado</th><th>Archivo</th><th className="num">Tamaño</th><th>Ubicación</th><th>Equipo</th><th>Mensaje</th></tr></thead>
            <tbody>{hist.length === 0 ? <tr><td colSpan={8} className="vacio">Sin operaciones todavía.</td></tr> : hist.map((h) => (
              <tr key={h.id}><td>{fechaHora(h.fecha)}</td><td>{TIPO[h.tipo] ?? h.tipo}</td><td><span className={'chip ' + (EST[h.estado]?.[1] ?? '')}>{EST[h.estado]?.[0] ?? h.estado}</span></td>
                <td style={{ wordBreak: 'break-all' }}>{h.archivo ?? '—'}</td><td className="num">{h.tamano ? tamanoLegible(h.tamano) : '—'}</td><td>{h.ubicacion ?? '—'}</td><td>{h.equipo ?? (h.tipo === 'servidor' ? 'Servidor' : '—')}</td><td>{h.mensaje ?? ''}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="ayuda">{exitosos.length} respaldo(s) exitoso(s) registrados. El historial se guarda en la base de datos: no se pierde al cerrar la app.</p>
        </div>
      )}

      {p === 'restaurar' && (
        <div className="tarjeta" style={{ maxWidth: 820 }}>
          <h2>Restaurar copia de seguridad</h2>
          <p style={{ marginTop: 0 }}>Elige un archivo ZIP de respaldo desde cualquier carpeta o memoria USB. Antes de restaurar, la app guarda automáticamente un respaldo del estado actual (en tu carpeta y en el servidor). La restauración es <strong>todo o nada</strong>: si algo falla, los datos quedan como estaban.</p>
          <input ref={input} type="file" accept=".zip,application/zip" style={{ display: 'none' }} onChange={(e) => { elegirArchivo(e.target.files?.[0]); e.target.value = '' }} />
          <button className="sec" disabled={ocupado} onClick={() => input.current?.click()}>{ocupado ? 'Revisando el archivo…' : 'Elegir archivo ZIP'}</button>
          {elegido && (
            <div style={{ marginTop: 14 }}>
              <div className="estado-respaldo">
                <div><span>Archivo</span><strong style={{ wordBreak: 'break-all' }}>{elegido.a.nombre}</strong></div>
                <div><span>Fecha y hora del respaldo</span><strong>{elegido.a.manifiesto.creado_local}</strong></div>
                <div><span>Tamaño</span><strong>{tamanoLegible(elegido.a.tamanoZip)}</strong><span>{registros(elegido.a.manifiesto.tablas).toLocaleString('es-BO')} registros en {Object.keys(elegido.a.manifiesto.tablas).length} tablas</span></div>
                <div><span>Creado con</span><strong>App de control · versión {elegido.a.manifiesto.version_app}</strong><span>{elegido.a.manifiesto.origen === 'servidor' ? 'Copia del servidor' : `Equipo ${elegido.a.manifiesto.equipo}`}</span></div>
                <div><span>Integridad</span><strong style={{ color: elegido.v.valido ? 'var(--verde)' : 'var(--peligro)' }}>{elegido.v.valido ? '✓ Archivo sano y firmado por esta app' : '✗ No se puede restaurar'}</strong>{!elegido.v.valido && <span>{elegido.v.motivo}</span>}</div>
                <div><span>Compatibilidad</span><strong>{!elegido.v.valido ? '—' : elegido.v.avisos?.length ? 'Compatible, con avisos' : 'Compatible'}</strong></div>
              </div>
              {elegido.v.avisos?.map((a) => <Aviso key={a} tipo="info">{a}</Aviso>)}
              {elegido.v.valido && <div className="acciones"><button className="peligro" onClick={() => setConfirmar({ tipo: 'archivo' })}>Restaurar este respaldo</button></div>}
            </div>
          )}
          <p className="ayuda">También puedes restaurar directamente una copia del servidor (pestaña "Copias del servidor").</p>
        </div>
      )}

      {pregCrear && (
        <Modal titulo="¿Dónde guardar los respaldos?" onCerrar={() => setPregCrear(null)}>
          <p style={{ marginTop: 0 }}>Elegiste la carpeta <strong>"{pregCrear.name}"</strong>. ¿Quieres que la app cree adentro una carpeta <strong>"Respaldos GasBol"</strong> para tenerlos ordenados?</p>
          <div className="acciones">
            <button onClick={() => usarCarpeta(true)}>Sí, crear "Respaldos GasBol"</button>
            <button className="sec" onClick={() => usarCarpeta(false)}>No, usar "{pregCrear.name}"</button>
          </div>
        </Modal>
      )}
      {confirmar && (
        <Modal titulo="Confirmar restauración" onCerrar={() => { setConfirmar(null); setTexto('') }}>
          <Aviso tipo="error">Todos los datos actuales se reemplazarán por los del respaldo del {confirmar.tipo === 'archivo' ? elegido?.a.manifiesto.creado_local : fechaHora(confirmar.c.creado)}. Lo registrado después de esa fecha dejará de verse (queda guardado en el respaldo automático que se hace antes).</Aviso>
          <ol style={{ lineHeight: 1.6 }}>
            <li>Se hace un respaldo del estado actual y se verifica.</li>
            <li>Mientras se restaura, nadie puede registrar nada.</li>
            <li>Se cargan todos los datos y se comprueba que cada tabla quede completa.</li>
            <li>Si algo falla, no cambia nada. Si sale bien, la app se recarga.</li>
          </ol>
          <div className="campo" style={{ maxWidth: 300 }}><label>Escribe RESTAURAR para confirmar</label><input value={texto} onChange={(e) => setTexto(e.target.value.toUpperCase())} /></div>
          <div className="acciones"><button className="peligro" disabled={texto !== 'RESTAURAR'} onClick={hacerRestaurar}>Restaurar</button><button className="sec" onClick={() => { setConfirmar(null); setTexto('') }}>Cancelar</button></div>
        </Modal>
      )}
    </>
  )
}
