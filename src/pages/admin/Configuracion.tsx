import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { mensajeError } from '../../lib/formato'
import { CATALOGOS, type Catalogo, type Configuracion as Cfg, type Perfil, type Servicio, type Sucursal, type TipoCatalogo } from '../../types'
import { useCatalogos } from '../../hooks/useCatalogos'
import { bs, fecha, hoyISO } from '../../lib/formato'
import { TIPOS_CUENTA, type Cuenta, type GastoConcepto, type GastoGrupo, type PrecioPrograma, type TipoCuenta } from '../../types'
import { useGastos } from '../../hooks/useGastos'
import Aviso from '../../components/Aviso'
import Modal from '../../components/Modal'

type Pestana = 'parametros' | 'listas' | 'sucursales' | 'servicios' | 'programa' | 'cuentas' | 'gastos'
const ACTUALIZA = [
  { v: 'ninguno', t: 'Ninguna' }, { v: 'conversion', t: 'Conversión' },
  { v: 'mantenimiento', t: 'Mantenimiento' }, { v: 'recalificacion', t: 'Recalificación' },
]

export default function Configuracion() {
  const { recargar } = useAuth()
  const [params] = useSearchParams()
  const PESTANAS: Pestana[] = ['parametros', 'listas', 'sucursales', 'servicios', 'programa', 'cuentas', 'gastos']
  const [p, setP] = useState<Pestana>(PESTANAS.includes(params.get('p') as Pestana) ? params.get('p') as Pestana : 'parametros')
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [sucs, setSucs] = useState<Sucursal[]>([])
  const [servs, setServs] = useState<Servicio[]>([])
  const [socios, setSocios] = useState<Perfil[]>([])
  const [nuevoServ, setNuevoServ] = useState<{ nombre: string; precio_base: string; costo_mo: string; meses_proximo: string; actualiza: Servicio['actualiza'] } | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)

  const cargar = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([
      supabase.from('configuracion').select('*').eq('id', 1).maybeSingle(),
      supabase.from('sucursales').select('*').order('nombre'),
      supabase.from('servicios').select('*').order('orden'),
      supabase.from('profiles').select('*').eq('rol', 'socio').eq('activo', true),
    ])
    setCfg(a.data as Cfg); setSucs((b.data as Sucursal[]) ?? []); setServs((c.data as Servicio[]) ?? []); setSocios((d.data as Perfil[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const ok = (m: string) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }

  async function guardarCfg(e: FormEvent) {
    e.preventDefault()
    const { id: _id, ...resto } = cfg!
    const { error } = await supabase.from('configuracion').update({ ...resto, actualizado: new Date().toISOString() }).eq('id', 1)
    error ? err(error) : ok('Parámetros guardados.')
  }

  async function guardarSucursal(s: Sucursal) {
    const { id, ...resto } = s
    const { error } = await supabase.from('sucursales').update(resto).eq('id', id)
    if (error) return err(error)
    ok(`Sucursal ${s.nombre} guardada.`); recargar()
  }

  async function nuevaSucursal() {
    const nombre = window.prompt('Nombre de la nueva sucursal')?.trim()
    if (!nombre) return
    const { error } = await supabase.from('sucursales').insert({ nombre })
    if (error) return err(error)
    cargar(); recargar()
  }

  async function guardarServicio(s: Servicio) {
    const { id, ...resto } = s
    const { error } = await supabase.from('servicios').update(resto).eq('id', id)
    error ? err(error) : ok(`Servicio "${s.nombre}" guardado.`)
  }

  async function crearServicio(e: FormEvent) {
    e.preventDefault()
    const f = nuevoServ!
    const { error } = await supabase.from('servicios').insert({
      nombre: f.nombre.trim(), precio_base: Number(f.precio_base) || 0, costo_mo: Number(f.costo_mo) || 0, meses_proximo: Number(f.meses_proximo) || 0,
      actualiza: f.actualiza, orden: Math.max(0, ...servs.map((x) => x.orden)) + 1,
    })
    if (error) return err(error)
    setNuevoServ(null); ok(`Servicio "${f.nombre.trim()}" creado.`); cargar()
  }

  const setSuc = (i: number, cambio: Partial<Sucursal>) => setSucs((l) => l.map((x, j) => (j === i ? { ...x, ...cambio } : x)))
  const setServ = (i: number, cambio: Partial<Servicio>) => setServs((l) => l.map((x, j) => (j === i ? { ...x, ...cambio } : x)))

  return (
    <>
      <div className="encabezado"><div><h1>Configuración</h1><p>Solo los socios pueden cambiar estos valores. Todo cambio queda en la auditoría.</p></div></div>
      <div className="pestanas">
        <button className={p === 'parametros' ? 'activa' : ''} onClick={() => setP('parametros')}>Parámetros</button>
        <button className={p === 'programa' ? 'activa' : ''} onClick={() => setP('programa')}>Precios del programa</button>
        <button className={p === 'cuentas' ? 'activa' : ''} onClick={() => setP('cuentas')}>Cuentas bancarias</button>
        <button className={p === 'gastos' ? 'activa' : ''} onClick={() => setP('gastos')}>Gastos</button>
        <button className={p === 'listas' ? 'activa' : ''} onClick={() => setP('listas')}>Listas</button>
        <button className={p === 'sucursales' ? 'activa' : ''} onClick={() => setP('sucursales')}>Sucursales</button>
        <button className={p === 'servicios' ? 'activa' : ''} onClick={() => setP('servicios')}>Servicios y precios</button>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      {p === 'parametros' && cfg && (
        <form className="tarjeta" onSubmit={guardarCfg} style={{ maxWidth: 760 }}>
          <div className="campos">
            <div className="campo"><label>Límite de compra para doble aprobación (Bs)</label><input type="number" step="0.01" min="0" value={cfg.limite_compra_doble} onChange={(e) => setCfg({ ...cfg, limite_compra_doble: Number(e.target.value) })} /><div className="ayuda">Desde este monto la compra necesita a los dos socios.</div></div>
            <div className="campo"><label>Fondo mínimo de caja (Bs)</label><input type="number" step="0.01" min="0" value={cfg.fondo_minimo} onChange={(e) => setCfg({ ...cfg, fondo_minimo: Number(e.target.value) })} /><div className="ayuda">Si el flujo proyectado baja de aquí, alerta a Delfo.</div></div>
            <div className="campo"><label>Días que tarda el programa en pagar</label><input type="number" min="1" max="180" value={cfg.dias_pago_programa ?? 30} onChange={(e) => setCfg({ ...cfg, dias_pago_programa: Number(e.target.value) })} /><div className="ayuda">Desde el envío. Se usa para el flujo de caja.</div></div>
            <div className="campo"><label>IVA incluido en los precios (%)</label><input type="number" step="0.01" min="0" max="50" value={cfg.iva_pct ?? 13} onChange={(e) => setCfg({ ...cfg, iva_pct: Number(e.target.value) })} /><div className="ayuda">Bolivia: 13 %. Lo debe confirmar el contador.</div></div>
            <div className="campo"><label>IT incluido en los precios (%)</label><input type="number" step="0.01" min="0" max="50" value={cfg.it_pct ?? 3} onChange={(e) => setCfg({ ...cfg, it_pct: Number(e.target.value) })} /><div className="ayuda">Bolivia: 3 %. Solo se aplica a ventas con factura.</div></div>
            <div className="campo"><label>Costo de lo comprado con factura</label><select value={cfg.costo_sin_credito_fiscal ? 's' : 'n'} onChange={(e) => setCfg({ ...cfg, costo_sin_credito_fiscal: e.target.value === 's' })}><option value="s">Sin el IVA (se recupera como crédito fiscal)</option><option value="n">Con el IVA (precio completo)</option></select></div>
            <div className="campo"><label>Repartir gastos generales según</label><select value={cfg.base_reparto ?? 'ventas'} onChange={(e) => setCfg({ ...cfg, base_reparto: e.target.value as 'ventas' })}><option value="ventas">Lo que vendió cada sucursal</option><option value="unidades">Servicios y productos vendidos</option><option value="gastos_propios">Gastos fijos propios de cada sucursal</option></select><div className="ayuda">Siempre con datos reales del periodo, nunca un porcentaje a mano.</div></div>
            <div className="campo"><label>Días de crédito a clientes (por defecto)</label><input type="number" min="0" max="180" value={cfg.dias_credito_cliente ?? 30} onChange={(e) => setCfg({ ...cfg, dias_credito_cliente: Number(e.target.value) })} /><div className="ayuda">Para saber cuándo vence un saldo sin fecha de crédito.</div></div>
            <div className="campo"><label>Días de anticipación para avisar</label><input type="number" min="1" max="60" value={cfg.dias_aviso} onChange={(e) => setCfg({ ...cfg, dias_aviso: Number(e.target.value) })} /></div>
            <div className="campo"><label>Hora de cierre de caja</label><input type="time" value={cfg.hora_cierre.slice(0, 5)} onChange={(e) => setCfg({ ...cfg, hora_cierre: e.target.value })} /></div>
            <div className="campo ancho"><label>Plantilla del mensaje de WhatsApp</label>
              <textarea rows={3} value={cfg.plantilla_whatsapp} onChange={(e) => setCfg({ ...cfg, plantilla_whatsapp: e.target.value })} />
              <div className="ayuda">Usa {'{nombre}'}, {'{placa}'}, {'{servicio}'} y {'{fecha}'}: la app los reemplaza por los datos del cliente.</div>
            </div>
          </div>
          <div className="acciones"><button>Guardar parámetros</button></div>
        </form>
      )}

      {p === 'listas' && <Listas onMsg={setMsg} />}
      {p === 'gastos' && <Gastos onMsg={(m) => { setMsg(m); window.scrollTo(0, 0) }} />}
      {p === 'cuentas' && <CuentasBancarias sucursales={sucs} onMsg={(m) => { setMsg(m); window.scrollTo(0, 0) }} />}
      {p === 'programa' && <PreciosPrograma servicios={servs} onMsg={(m) => { setMsg(m); window.scrollTo(0, 0) }} />}

      {p === 'sucursales' && (
        <>
          {sucs.map((s, i) => (
            <form key={s.id} className="tarjeta" onSubmit={(e) => { e.preventDefault(); guardarSucursal(s) }}>
              <div className="campos">
                <div className="campo"><label>Nombre</label><input required value={s.nombre} onChange={(e) => setSuc(i, { nombre: e.target.value })} /></div>
                <div className="campo"><label>Dirección</label><input value={s.direccion ?? ''} onChange={(e) => setSuc(i, { direccion: e.target.value })} /></div>
                <div className="campo"><label>Socio responsable</label>
                  <select value={s.socio_responsable ?? ''} onChange={(e) => setSuc(i, { socio_responsable: e.target.value || null })}>
                    <option value="">—</option>{socios.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                  </select>
                </div>
                <div className="campo"><label>Tope de caja chica (Bs)</label><input type="number" step="0.01" min="0" value={s.tope_caja_chica} onChange={(e) => setSuc(i, { tope_caja_chica: Number(e.target.value) })} /></div>
                <div className="campo"><label>Días trabajados al mes</label><input type="number" min="1" max="31" value={s.dias_trabajo_mes} onChange={(e) => setSuc(i, { dias_trabajo_mes: Number(e.target.value) })} /></div>
                <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={s.activa} onChange={(e) => setSuc(i, { activa: e.target.checked })} /> Activa</label></div>
              </div>
              <div className="acciones"><button>Guardar {s.nombre}</button></div>
            </form>
          ))}
          <button className="sec" onClick={nuevaSucursal}>+ Agregar sucursal</button>
        </>
      )}

      {p === 'servicios' && (
        <>
          <div className="encabezado" style={{ marginBottom: 10 }}>
            <p className="ayuda" style={{ margin: 0, maxWidth: 640 }}>
              El precio base es una sugerencia: en cada orden se anota el precio acordado con el cliente.
              Los meses de "Mantenimiento" y "Recalificación" calculan las fechas de los próximos avisos.
            </p>
            <button onClick={() => setNuevoServ({ nombre: '', precio_base: '0', costo_mo: '0', meses_proximo: '0', actualiza: 'ninguno' })}>+ Nuevo servicio</button>
          </div>
          <div className="tabla-env">
            <table>
              <thead><tr><th>Servicio</th><th className="num">Precio base (Bs)</th><th className="num">Mano de obra (Bs)</th><th className="num">Meses hasta el próximo</th><th>Actualiza la fecha de</th><th>Activo</th><th></th></tr></thead>
              <tbody>
                {servs.map((s, i) => (
                  <tr key={s.id} className={s.activo ? '' : 'anulado'}>
                    <td><input value={s.nombre} onChange={(e) => setServ(i, { nombre: e.target.value })} /></td>
                    <td className="num"><input type="number" step="0.01" min="0" style={{ width: 110 }} value={s.precio_base} onChange={(e) => setServ(i, { precio_base: Number(e.target.value) })} /></td>
                    <td className="num"><input type="number" step="0.01" min="0" style={{ width: 100 }} value={s.costo_mo ?? 0} onChange={(e) => setServ(i, { costo_mo: Number(e.target.value) })} /></td>
                    <td className="num"><input type="number" min="0" style={{ width: 80 }} value={s.meses_proximo} onChange={(e) => setServ(i, { meses_proximo: Number(e.target.value) })} /></td>
                    <td><select value={s.actualiza} onChange={(e) => setServ(i, { actualiza: e.target.value as Servicio['actualiza'] })}>{ACTUALIZA.map((a) => <option key={a.v} value={a.v}>{a.t}</option>)}</select></td>
                    <td><input type="checkbox" style={{ width: 'auto' }} checked={s.activo} onChange={(e) => setServ(i, { activo: e.target.checked })} /></td>
                    <td><button className="chico" onClick={() => guardarServicio(s)}>Guardar</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ayuda">Un servicio que ya no se ofrece se desmarca en "Activo" (no se borra, para no perder el historial de órdenes).</p>
        </>
      )}

      {nuevoServ && (
        <Modal titulo="Nuevo servicio" onCerrar={() => setNuevoServ(null)}>
          <form onSubmit={crearServicio}>
            <div className="campos">
              <div className="campo ancho"><label>Nombre del servicio *</label><input required autoFocus value={nuevoServ.nombre} onChange={(e) => setNuevoServ({ ...nuevoServ, nombre: e.target.value })} placeholder="Ej: Cambio de reductor, Revisión de fugas…" /></div>
              <div className="campo"><label>Precio base (Bs)</label><input type="number" step="0.01" min="0" value={nuevoServ.precio_base} onChange={(e) => setNuevoServ({ ...nuevoServ, precio_base: e.target.value })} /></div>
              <div className="campo"><label>Mano de obra (Bs)</label><input type="number" step="0.01" min="0" value={nuevoServ.costo_mo} onChange={(e) => setNuevoServ({ ...nuevoServ, costo_mo: e.target.value })} /><div className="ayuda">Se resta del precio para calcular la ganancia.</div></div>
              <div className="campo"><label>Meses hasta el próximo</label><input type="number" min="0" value={nuevoServ.meses_proximo} onChange={(e) => setNuevoServ({ ...nuevoServ, meses_proximo: e.target.value })} /><div className="ayuda">0 si no genera un próximo aviso.</div></div>
              <div className="campo"><label>Actualiza la fecha de</label>
                <select value={nuevoServ.actualiza} onChange={(e) => setNuevoServ({ ...nuevoServ, actualiza: e.target.value as Servicio['actualiza'] })}>{ACTUALIZA.map((a) => <option key={a.v} value={a.v}>{a.t}</option>)}</select>
              </div>
            </div>
            <div className="acciones"><button>Crear servicio</button><button type="button" className="sec" onClick={() => setNuevoServ(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}

/** Listas que se registran antes y luego se eligen en los formularios */
function Listas({ onMsg }: { onMsg: (m: { t: 'ok' | 'error'; m: string }) => void }) {
  const { todos, recargar } = useCatalogos()
  const [nuevos, setNuevos] = useState<Record<string, string>>({})

  async function agregar(tipo: TipoCatalogo) {
    const valor = (nuevos[tipo] ?? '').trim()
    if (!valor) return
    const orden = Math.max(0, ...todos.filter((c) => c.tipo === tipo).map((c) => c.orden)) + 1
    const { error } = await supabase.from('catalogos').insert({ tipo, valor, orden })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setNuevos({ ...nuevos, [tipo]: '' }); recargar()
  }

  async function cambiar(c: Catalogo, cambio: Partial<Catalogo>) {
    const { error } = await supabase.from('catalogos').update(cambio).eq('id', c.id)
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    recargar()
  }

  async function renombrar(c: Catalogo) {
    const valor = window.prompt('Nuevo texto (los registros que ya usan el valor anterior lo conservan)', c.valor)?.trim()
    if (valor && valor !== c.valor) cambiar(c, { valor })
  }

  return (
    <>
      <p className="ayuda" style={{ marginTop: 0 }}>
        Estas listas aparecen en los formularios de clientes y vehículos, y se usan para revisar la plantilla Excel.
        Un valor que ya no se usa se <strong>desactiva</strong> (no se borra, para no perder el historial).
      </p>
      <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(330px,1fr))' }}>
        {CATALOGOS.map((cat) => {
          const items = todos.filter((c) => c.tipo === cat.tipo)
          return (
            <div className="tarjeta" key={cat.tipo} style={{ marginBottom: 0 }}>
              <h2>{cat.titulo}</h2>
              <table><tbody>
                {items.map((c) => (
                  <tr key={c.id} className={c.activo ? '' : 'anulado'}>
                    <td>{c.valor}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="sec chico" onClick={() => renombrar(c)}>Editar</button>{' '}
                      <button className="sec chico" onClick={() => cambiar(c, { activo: !c.activo })}>{c.activo ? 'Desactivar' : 'Activar'}</button>
                    </td>
                  </tr>
                ))}
              </tbody></table>
              <form className="buscador" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); agregar(cat.tipo) }}>
                <input style={{ textTransform: 'none', fontSize: '.9rem' }} placeholder={cat.ejemplo} value={nuevos[cat.tipo] ?? ''} onChange={(e) => setNuevos({ ...nuevos, [cat.tipo]: e.target.value })} />
                <button className="chico">+ Agregar</button>
              </form>
            </div>
          )
        })}
      </div>
    </>
  )
}

/** Precios fijados por el programa del gobierno, con fecha de vigencia (cuando cambian se agrega uno nuevo) */
function PreciosPrograma({ servicios, onMsg }: { servicios: Servicio[]; onMsg: (m: { t: 'ok' | 'error'; m: string }) => void }) {
  const [precios, setPrecios] = useState<PrecioPrograma[]>([])
  const [nuevo, setNuevo] = useState<{ servicio_id: string; precio_total: string; paga_programa: string; vigente_desde: string; observaciones: string } | null>(null)
  const [verHistorial, setVerHistorial] = useState<string | null>(null)
  const hoy = hoyISO()

  const cargar = useCallback(async () => {
    const { data } = await supabase.from('precios_programa').select('*').order('vigente_desde', { ascending: false })
    setPrecios((data as PrecioPrograma[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const vigente = (sid: string) => precios.find((x) => x.servicio_id === sid && x.vigente_desde <= hoy)
  const futuro = (sid: string) => { const l = precios.filter((x) => x.servicio_id === sid && x.vigente_desde > hoy); return l[l.length - 1] }

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const f = nuevo!
    const { error } = await supabase.from('precios_programa').insert({
      servicio_id: f.servicio_id, precio_total: Number(f.precio_total), paga_programa: Number(f.paga_programa),
      vigente_desde: f.vigente_desde, observaciones: f.observaciones.trim() || null,
    })
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setNuevo(null); onMsg({ t: 'ok', m: 'Precio del programa guardado.' }); cargar()
  }

  const nombre = (sid: string) => servicios.find((s) => s.id === sid)?.nombre ?? ''

  return (
    <>
      <div className="encabezado" style={{ marginBottom: 10 }}>
        <p className="ayuda" style={{ margin: 0, maxWidth: 680 }}>
          Precios que fija el programa del gobierno. Cuando el programa los cambie, agrega el <strong>nuevo precio con su fecha "vigente desde"</strong>:
          las órdenes nuevas toman el precio vigente el día que se reciben y las anteriores conservan el suyo. No se borra nada.
        </p>
        <button onClick={() => setNuevo({ servicio_id: '', precio_total: '', paga_programa: '', vigente_desde: hoy, observaciones: '' })}>+ Nuevo precio</button>
      </div>
      <div className="tabla-env">
        <table>
          <thead><tr><th>Servicio</th><th className="num">Precio total</th><th className="num">Paga el programa</th><th className="num">Paga el cliente</th><th>Vigente desde</th><th></th></tr></thead>
          <tbody>
            {servicios.filter((s) => s.activo).map((s) => {
              const v = vigente(s.id); const fu = futuro(s.id)
              return (
                <tr key={s.id}>
                  <td><strong>{s.nombre}</strong>{fu && <div className="ayuda">Desde {fecha(fu.vigente_desde)}: {bs(fu.precio_total)} (programa {bs(fu.paga_programa)})</div>}</td>
                  {v ? <>
                    <td className="num">{bs(v.precio_total)}</td><td className="num">{bs(v.paga_programa)}</td>
                    <td className="num">{bs(Number(v.precio_total) - Number(v.paga_programa))}</td><td>{fecha(v.vigente_desde)}</td>
                  </> : <td colSpan={4} className="ayuda">Sin precio del programa</td>}
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="sec chico" onClick={() => setNuevo({ servicio_id: s.id, precio_total: v ? String(v.precio_total) : '', paga_programa: v ? String(v.paga_programa) : '', vigente_desde: hoy, observaciones: '' })}>{v ? 'Nuevo precio' : 'Cargar precio'}</button>{' '}
                    {precios.some((x) => x.servicio_id === s.id) && <button className="sec chico" onClick={() => setVerHistorial(s.id)}>Historial</button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {nuevo && (
        <Modal titulo="Precio del programa" onCerrar={() => setNuevo(null)}>
          <form onSubmit={guardar}>
            <div className="campos">
              <div className="campo ancho"><label>Servicio *</label>
                <select required value={nuevo.servicio_id} onChange={(e) => setNuevo({ ...nuevo, servicio_id: e.target.value })}>
                  <option value="">Elegir…</option>{servicios.filter((s) => s.activo).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                </select>
              </div>
              <div className="campo"><label>Precio total (Bs) *</label><input type="number" step="0.01" min="0" required value={nuevo.precio_total} onChange={(e) => setNuevo({ ...nuevo, precio_total: e.target.value })} /></div>
              <div className="campo"><label>Paga el programa (Bs) *</label><input type="number" step="0.01" min="0" required value={nuevo.paga_programa} onChange={(e) => setNuevo({ ...nuevo, paga_programa: e.target.value })} /></div>
              <div className="campo"><label>Paga el cliente</label><input disabled value={bs(Math.max(Number(nuevo.precio_total) - Number(nuevo.paga_programa), 0))} /></div>
              <div className="campo"><label>Vigente desde *</label><input type="date" required value={nuevo.vigente_desde} onChange={(e) => setNuevo({ ...nuevo, vigente_desde: e.target.value })} /></div>
              <div className="campo ancho"><label>Observaciones</label><input value={nuevo.observaciones} onChange={(e) => setNuevo({ ...nuevo, observaciones: e.target.value })} placeholder="Ej: resolución o comunicado del programa" /></div>
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setNuevo(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {verHistorial && (
        <Modal titulo={`Historial de precios · ${nombre(verHistorial)}`} onCerrar={() => setVerHistorial(null)}>
          <div className="tabla-env"><table>
            <thead><tr><th>Vigente desde</th><th className="num">Total</th><th className="num">Programa</th><th className="num">Cliente</th><th>Observaciones</th></tr></thead>
            <tbody>{precios.filter((x) => x.servicio_id === verHistorial).map((x) => (
              <tr key={x.id}><td>{fecha(x.vigente_desde)} {x.vigente_desde > hoy && <span className="chip amarillo">futuro</span>}</td><td className="num">{bs(x.precio_total)}</td><td className="num">{bs(x.paga_programa)}</td><td className="num">{bs(Number(x.precio_total) - Number(x.paga_programa))}</td><td>{x.observaciones ?? '—'}</td></tr>
            ))}</tbody>
          </table></div>
        </Modal>
      )}
    </>
  )
}

/** Cuentas del banco: una QR por sucursal, la del programa y la de ahorro (utilidades) */
function CuentasBancarias({ sucursales, onMsg }: { sucursales: Sucursal[]; onMsg: (m: { t: 'ok' | 'error'; m: string }) => void }) {
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [form, setForm] = useState<(Omit<Cuenta, 'id' | 'saldo_inicial'> & { id?: string; saldo_inicial: string }) | null>(null)

  const cargar = useCallback(async () => {
    const { data } = await supabase.from('cuentas').select('*').order('tipo').order('nombre')
    setCuentas((data as Cuenta[]) ?? [])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const f = form!
    const datos = {
      nombre: f.nombre.trim(), tipo: f.tipo, banco: f.banco?.trim() || null, numero: f.numero?.trim() || null,
      sucursal_id: f.tipo === 'qr_sucursal' ? f.sucursal_id : null, saldo_inicial: Number(f.saldo_inicial) || 0,
      fecha_inicio: f.fecha_inicio, activa: f.activa,
    }
    const { error } = f.id ? await supabase.from('cuentas').update(datos).eq('id', f.id) : await supabase.from('cuentas').insert(datos)
    if (error) return onMsg({ t: 'error', m: mensajeError(error).includes('uq_cuenta_qr') ? 'Esa sucursal ya tiene una cuenta QR activa.' : mensajeError(error) })
    setForm(null); onMsg({ t: 'ok', m: 'Cuenta guardada.' }); cargar()
  }

  const nombreSuc = (id: string | null) => sucursales.find((s) => s.id === id)?.nombre ?? '—'

  return (
    <>
      <div className="encabezado" style={{ marginBottom: 10 }}>
        <p className="ayuda" style={{ margin: 0, maxWidth: 680 }}>
          Cada sucursal tiene su <strong>cuenta QR</strong>: los cobros por QR entran ahí y su saldo aparece en el cierre diario.
          Además están la <strong>cuenta del programa</strong> (donde paga el gobierno) y la de <strong>ahorro (utilidades)</strong>.
          Pon el <strong>saldo inicial</strong> que tiene hoy cada cuenta en el banco y la fecha desde la que la app lleva el saldo.
        </p>
        <button onClick={() => setForm({ nombre: '', tipo: 'otra', banco: '', numero: '', sucursal_id: null, saldo_inicial: '0', fecha_inicio: hoyISO(), activa: true })}>+ Nueva cuenta</button>
      </div>
      <div className="tabla-env">
        <table>
          <thead><tr><th>Cuenta</th><th>Tipo</th><th>Sucursal</th><th>Banco / N°</th><th className="num">Saldo inicial</th><th>Desde</th><th>Estado</th><th></th></tr></thead>
          <tbody>
            {cuentas.map((c) => (
              <tr key={c.id} className={c.activa ? '' : 'anulado'}>
                <td><strong>{c.nombre}</strong></td><td>{TIPOS_CUENTA[c.tipo]}</td><td>{c.tipo === 'qr_sucursal' ? nombreSuc(c.sucursal_id) : '—'}</td>
                <td>{[c.banco, c.numero].filter(Boolean).join(' · ') || '—'}</td>
                <td className="num">{bs(c.saldo_inicial)}</td><td>{fecha(c.fecha_inicio)}</td>
                <td>{c.activa ? <span className="chip verde">Activa</span> : <span className="chip">Inactiva</span>}</td>
                <td><button className="sec chico" onClick={() => setForm({ ...c, saldo_inicial: String(c.saldo_inicial) })}>Editar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ayuda">Los saldos de cada cuenta y sus movimientos se ven en Caja → Cuentas del banco.</p>

      {form && (
        <Modal titulo={form.id ? `Editar ${form.nombre}` : 'Nueva cuenta'} onCerrar={() => setForm(null)}>
          <form onSubmit={guardar}>
            <div className="campos">
              <div className="campo"><label>Nombre *</label><input required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej: QR Mutualista" /></div>
              <div className="campo"><label>Tipo *</label>
                <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoCuenta })}>
                  {(Object.keys(TIPOS_CUENTA) as TipoCuenta[]).map((t) => <option key={t} value={t}>{TIPOS_CUENTA[t]}</option>)}
                </select>
              </div>
              {form.tipo === 'qr_sucursal' && (
                <div className="campo"><label>Sucursal *</label>
                  <select required value={form.sucursal_id ?? ''} onChange={(e) => setForm({ ...form, sucursal_id: e.target.value || null })}>
                    <option value="">Elegir…</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                  </select>
                </div>
              )}
              <div className="campo"><label>Banco</label><input value={form.banco ?? ''} onChange={(e) => setForm({ ...form, banco: e.target.value })} /></div>
              <div className="campo"><label>N° de cuenta (referencia)</label><input value={form.numero ?? ''} onChange={(e) => setForm({ ...form, numero: e.target.value })} placeholder="Ej: últimos 4 dígitos" /></div>
              <div className="campo"><label>Saldo inicial (Bs)</label><input type="number" step="0.01" value={form.saldo_inicial} onChange={(e) => setForm({ ...form, saldo_inicial: e.target.value })} /></div>
              <div className="campo"><label>La app lleva el saldo desde</label><input type="date" required value={form.fecha_inicio} onChange={(e) => setForm({ ...form, fecha_inicio: e.target.value })} /><div className="ayuda">Los movimientos anteriores a esta fecha no cuentan.</div></div>
              {form.id && <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={form.activa} onChange={(e) => setForm({ ...form, activa: e.target.checked })} /> Activa</label></div>}
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setForm(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}

/** Clasificación de los gastos de la empresa: grupos y sus conceptos (productos o servicios) */
function Gastos({ onMsg }: { onMsg: (m: { t: 'ok' | 'error'; m: string }) => void }) {
  const { grupos, conceptos, recargar } = useGastos()
  const [fg, setFg] = useState<Partial<GastoGrupo> | null>(null)
  const [fc, setFc] = useState<Partial<GastoConcepto> | null>(null)
  const [verInactivos, setVerInactivos] = useState(false)

  async function guardarGrupo(e: FormEvent) {
    e.preventDefault()
    const d = { nombre: fg!.nombre!.trim(), descripcion: fg!.descripcion?.trim() || null, activo: fg!.activo ?? true,
      orden: fg!.orden ?? Math.max(0, ...grupos.map((g) => g.orden)) + 1 }
    const { error } = fg!.id ? await supabase.from('gasto_grupos').update(d).eq('id', fg!.id) : await supabase.from('gasto_grupos').insert(d)
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setFg(null); onMsg({ t: 'ok', m: 'Grupo guardado.' }); recargar()
  }
  async function guardarConcepto(e: FormEvent) {
    e.preventDefault()
    const d = { grupo_id: fc!.grupo_id!, nombre: fc!.nombre!.trim(), descripcion: fc!.descripcion?.trim() || null,
      tipo: fc!.tipo ?? 'servicio', activo: fc!.activo ?? true }
    const { error } = fc!.id ? await supabase.from('gasto_conceptos').update(d).eq('id', fc!.id) : await supabase.from('gasto_conceptos').insert(d)
    if (error) return onMsg({ t: 'error', m: mensajeError(error) })
    setFc(null); onMsg({ t: 'ok', m: 'Concepto guardado.' }); recargar()
  }

  return (
    <>
      <div className="encabezado" style={{ marginBottom: 10 }}>
        <p className="ayuda" style={{ margin: 0, maxWidth: 680 }}>
          Clasificación de todos los gastos de la empresa. Cada <strong>grupo</strong> tiene sus <strong>conceptos</strong> (el producto o servicio en que se gasta).
          Al registrar un gasto de caja chica o un pago en efectivo o QR se elige el grupo y el concepto, así después se sabe en qué se gasta.
          Lo que ya no se usa se <strong>desactiva</strong>: no se borra, para no perder el historial.
        </p>
        <div className="acciones" style={{ marginTop: 0 }}>
          <button className="sec" onClick={() => setVerInactivos(!verInactivos)}>{verInactivos ? 'Ocultar inactivos' : 'Ver inactivos'}</button>
          <button onClick={() => setFg({})}>+ Nuevo grupo</button>
        </div>
      </div>
      <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(340px,1fr))' }}>
        {grupos.filter((g) => verInactivos || g.activo).map((g) => (
          <div key={g.id} className="tarjeta" style={{ marginBottom: 0, opacity: g.activo ? 1 : 0.6 }}>
            <div className="encabezado" style={{ marginBottom: 6 }}>
              <div><h2 style={{ margin: 0 }}>{g.nombre} {!g.activo && <span className="chip">inactivo</span>}</h2>{g.descripcion && <div className="ayuda">{g.descripcion}</div>}</div>
              <button className="sec chico" onClick={() => setFg(g)}>Editar</button>
            </div>
            <table><tbody>
              {conceptos.filter((c) => c.grupo_id === g.id && (verInactivos || c.activo)).map((c) => (
                <tr key={c.id} className={c.activo ? '' : 'anulado'}>
                  <td>{c.nombre}{c.descripcion && <div className="ayuda">{c.descripcion}</div>}</td>
                  <td><span className={'chip ' + (c.tipo === 'producto' ? 'amarillo' : '')}>{c.tipo}</span></td>
                  <td style={{ textAlign: 'right' }}><button className="sec chico" onClick={() => setFc(c)}>Editar</button></td>
                </tr>
              ))}
            </tbody></table>
            <button className="sec chico" style={{ marginTop: 8 }} onClick={() => setFc({ grupo_id: g.id, tipo: 'servicio' })}>+ Concepto</button>
          </div>
        ))}
      </div>

      {fg && (
        <Modal titulo={fg.id ? 'Editar grupo de gasto' : 'Nuevo grupo de gasto'} onCerrar={() => setFg(null)}>
          <form onSubmit={guardarGrupo}>
            <div className="campos">
              <div className="campo ancho"><label>Nombre del grupo *</label><input required value={fg.nombre ?? ''} onChange={(e) => setFg({ ...fg, nombre: e.target.value })} placeholder="Ej: Seguros" /></div>
              <div className="campo ancho"><label>Descripción</label><input value={fg.descripcion ?? ''} onChange={(e) => setFg({ ...fg, descripcion: e.target.value })} /></div>
              {fg.id && <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={fg.activo ?? true} onChange={(e) => setFg({ ...fg, activo: e.target.checked })} /> Activo</label></div>}
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setFg(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
      {fc && (
        <Modal titulo={fc.id ? 'Editar concepto de gasto' : 'Nuevo concepto de gasto'} onCerrar={() => setFc(null)}>
          <form onSubmit={guardarConcepto}>
            <div className="campos">
              <div className="campo"><label>Grupo *</label>
                <select required value={fc.grupo_id ?? ''} onChange={(e) => setFc({ ...fc, grupo_id: e.target.value })}>
                  {grupos.map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
                </select>
              </div>
              <div className="campo"><label>Es un…</label>
                <select value={fc.tipo ?? 'servicio'} onChange={(e) => setFc({ ...fc, tipo: e.target.value as 'producto' | 'servicio' })}>
                  <option value="servicio">Servicio</option><option value="producto">Producto</option>
                </select>
              </div>
              <div className="campo ancho"><label>Nombre del concepto *</label><input required value={fc.nombre ?? ''} onChange={(e) => setFc({ ...fc, nombre: e.target.value })} placeholder="Ej: Seguro del local" /></div>
              <div className="campo ancho"><label>Descripción</label><input value={fc.descripcion ?? ''} onChange={(e) => setFc({ ...fc, descripcion: e.target.value })} /></div>
              {fc.id && <div className="campo"><label><input type="checkbox" style={{ width: 'auto' }} checked={fc.activo ?? true} onChange={(e) => setFc({ ...fc, activo: e.target.checked })} /> Activo</label></div>}
            </div>
            <div className="acciones"><button>Guardar</button><button type="button" className="sec" onClick={() => setFc(null)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  )
}
