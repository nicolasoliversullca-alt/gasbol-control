/** Manuales: funciones, procedimientos, uso de la plataforma por rol y organigramas.
 *  El socio ve todos y elige qué imprimir; cada usuario ve el de su rol. Se imprime o guarda en PDF. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabase'
import { bs } from '../../lib/formato'
import { useAuth } from '../../hooks/useAuth'
import { useIdentidad } from '../../hooks/useIdentidad'
import { FUNCIONES as FUNCIONES_BASE, NOMBRE_QUIEN, NOMBRE_ROL, PLATAFORMA as PLATAFORMA_BASE, PROCEDIMIENTOS as PROCEDIMIENTOS_BASE, ROLES_MANUAL, papel, type RolManual } from '../../lib/manuales'
import { CSS_MANUAL, imprimirManual } from '../../lib/manualImprimir'

type Parte = 'organigrama' | 'funciones' | 'procedimientos' | 'plataforma'
const PARTES: [Parte, string][] = [['organigrama', 'Organigramas'], ['funciones', 'Manual de funciones'], ['procedimientos', 'Manual de procedimientos'], ['plataforma', 'Manual de uso de la plataforma']]
const hoy = () => new Date().toLocaleDateString('es-BO', { day: '2-digit', month: '2-digit', year: 'numeric' })

export default function Manuales() {
  const { perfil } = useAuth()
  const { empresa } = useIdentidad()
  const esSocio = perfil?.rol === 'socio'
  const miRol = (perfil?.rol ?? 'secretaria') as RolManual
  const [rol, setRol] = useState<RolManual | 'todos'>(esSocio ? 'todos' : miRol)
  const [partes, setPartes] = useState<Record<Parte, boolean>>({ organigrama: true, funciones: true, procedimientos: true, plataforma: true })
  const doc = useRef<HTMLDivElement>(null)
  // los valores de Configuración (monto de doble aprobación, hora de cierre) salen de la app, no quedan fijos en el texto
  const [cfg, setCfg] = useState<{ limite: string; hora: string }>({ limite: 'el monto de Configuración', hora: 'la hora de Configuración' })
  useEffect(() => {
    supabase.from('configuracion').select('limite_compra_doble, hora_cierre').eq('id', 1).maybeSingle().then(({ data }) => {
      const d = data as { limite_compra_doble: number | null; hora_cierre: string | null } | null
      if (d) setCfg({ limite: d.limite_compra_doble != null ? bs(Number(d.limite_compra_doble)) : 'el monto de Configuración', hora: d.hora_cierre ? d.hora_cierre.slice(0, 5) : 'la hora de Configuración' })
    })
  }, [])
  const { FUNCIONES, PROCEDIMIENTOS, PLATAFORMA } = useMemo(() => JSON.parse(JSON.stringify({ FUNCIONES: FUNCIONES_BASE, PROCEDIMIENTOS: PROCEDIMIENTOS_BASE, PLATAFORMA: PLATAFORMA_BASE })
    .replaceAll('{LIMITE}', cfg.limite).replaceAll('{HORA}', cfg.hora)) as { FUNCIONES: typeof FUNCIONES_BASE; PROCEDIMIENTOS: typeof PROCEDIMIENTOS_BASE; PLATAFORMA: typeof PLATAFORMA_BASE }, [cfg])
  const roles = rol === 'todos' ? ROLES_MANUAL : [rol]
  const procs = useMemo(() => PROCEDIMIENTOS.filter((p) => rol === 'todos' || p.roles.includes(rol)), [rol, PROCEDIMIENTOS])
  const titulo = rol === 'todos' ? 'Manual de la organización' : `Manual del puesto: ${NOMBRE_ROL[rol]}`
  let n = 0
  const num = () => ++n

  return (
    <>
      <style>{CSS_MANUAL}</style>
      <div className="encabezado"><div><h1>Manuales</h1>
        <p>Funciones, procedimientos y cómo usar la app {esSocio ? 'para cada rol' : 'en tu puesto'} · se imprime o guarda en PDF</p></div></div>

      <div className="tarjeta no-imprimir">
        <div className="campos">
          {esSocio ? (
            <div className="campo"><label>Rol</label>
              <select value={rol} onChange={(e) => setRol(e.target.value as RolManual | 'todos')}>
                <option value="todos">Todos los roles (manual completo)</option>
                {ROLES_MANUAL.map((r) => <option key={r} value={r}>{NOMBRE_ROL[r]}</option>)}
              </select></div>
          ) : <div className="campo"><label>Rol</label><div style={{ paddingTop: 8, fontWeight: 700 }}>{NOMBRE_ROL[miRol]}</div></div>}
          <div className="campo ancho"><label>Partes a incluir</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', paddingTop: 6 }}>
              {PARTES.map(([k, t]) => (
                <label key={k} style={{ fontWeight: 400, display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={partes[k]} onChange={(e) => setPartes({ ...partes, [k]: e.target.checked })} />{t}
                </label>
              ))}
            </div></div>
        </div>
        <div className="acciones">
          <button disabled={!Object.values(partes).some(Boolean)} onClick={() => doc.current && imprimirManual(doc.current.outerHTML, `${titulo} · ${empresa.nombre ?? 'GasBol'}`)}>Imprimir o guardar PDF</button>
        </div>
        <p className="ayuda">En la ventana de impresión elige la impresora o <strong>"Guardar como PDF"</strong>. Cada parte empieza en una hoja nueva.</p>
      </div>

      <div className="manual-doc" ref={doc}>
        <div className="manual-portada">
          <div className="manual-empresa">{empresa.razon_social || empresa.nombre || 'GasBol S.R.L.'}</div>
          <h1 className="manual-titulo">{titulo}</h1>
          <div className="manual-sub">
            {PARTES.filter(([k]) => partes[k]).map(([, t]) => t).join(' · ')}
          </div>
          <div className="manual-meta">Versión {hoy()} · Elaborado sobre la app de control de GasBol · Aprobado por: ____________________</div>
        </div>

        {partes.organigrama && (
          <Seccion t={`${num()}. Organigramas`}>
            <h3>{n}.1 Organigrama de la empresa</h3>
            <OrganigramaEmpresa />
            <p className="manual-nota">La secretaria está a cargo de su sucursal cuando no están los socios. Las líneas indican de quién depende cada puesto.</p>
            <h3>{n}.2 Organigrama del proceso principal: del vehículo que llega al cierre de caja</h3>
            <Carriles nodos={FLUJO_PRINCIPAL} flechas={FLECHAS_PRINCIPAL} />
            <h3>{n}.3 Organigrama de compras y pagos</h3>
            <Carriles nodos={FLUJO_COMPRAS} flechas={FLECHAS_COMPRAS} />
            <h3>{n}.4 Quién hace qué</h3>
            <table className="manual-tabla">
              <thead><tr><th>Procedimiento</th>{ROLES_MANUAL.map((r) => <th key={r} className="centro">{NOMBRE_ROL[r]}</th>)}</tr></thead>
              <tbody>{PROCEDIMIENTOS.map((p) => (
                <tr key={p.codigo}><td><strong>{p.codigo}</strong> {p.nombre}</td>
                  {ROLES_MANUAL.map((r) => { const x = papel(p, r); return <td key={r} className={'centro papel-' + x.toLowerCase()}>{x || '—'}</td> })}</tr>
              ))}</tbody>
            </table>
            <p className="manual-nota">Hace: lo registra en la app. Aprueba: autoriza, firma o revisa. Apoya: ayuda en el trabajo.</p>
          </Seccion>
        )}

        {partes.funciones && (
          <Seccion t={`${num()}. Manual de funciones`}>
            {FUNCIONES.filter((f) => roles.includes(f.rol)).map((f, i) => (
              <div className="manual-puesto" key={f.rol}>
                <h3>{n}.{i + 1} {f.cargo}</h3>
                <table className="manual-ficha"><tbody>
                  <tr><th>Equivale a</th><td>{f.equivale}</td></tr>
                  <tr><th>Depende de</th><td>{f.depende}</td></tr>
                  <tr><th>Supervisa a</th><td>{f.supervisa}</td></tr>
                  <tr><th>Objetivo del puesto</th><td>{f.objetivo}</td></tr>
                </tbody></table>
                {f.reparto && <><h4>Reparto entre los socios</h4><Lista items={f.reparto} /></>}
                <h4>Funciones</h4><Lista items={f.funciones} numerada />
                <h4>Responsabilidades</h4><Lista items={f.responsabilidades} />
                <div className="manual-dos">
                  <div><h4>Autoriza</h4><Lista items={f.autoriza} /></div>
                  <div><h4>No puede</h4><Lista items={f.noPuede} /></div>
                </div>
                <h4>Cómo se mide su trabajo</h4><Lista items={f.indicadores} />
                <h4>Perfil requerido</h4><Lista items={f.perfil} />
              </div>
            ))}
          </Seccion>
        )}

        {partes.procedimientos && (
          <Seccion t={`${num()}. Manual de procedimientos`}>
            {procs.map((p) => (
              <div className="manual-proc" key={p.codigo}>
                <h3>{p.codigo} · {p.nombre}</h3>
                <table className="manual-ficha"><tbody>
                  <tr><th>Objetivo</th><td>{p.objetivo}</td></tr>
                  <tr><th>Cuándo</th><td>{p.cuando}</td></tr>
                  <tr><th>Participan</th><td>{p.roles.map((r) => NOMBRE_ROL[r]).join(', ')}</td></tr>
                  <tr><th>En la app</th><td>{p.pantalla}</td></tr>
                </tbody></table>
                <table className="manual-tabla">
                  <thead><tr><th style={{ width: 34 }}>N°</th><th style={{ width: 120 }}>Quién</th><th>Qué hace</th></tr></thead>
                  <tbody>{p.pasos.map((x, i) => (
                    <tr key={i} className={rol !== 'todos' && x.quien === rol ? 'resalta' : ''}><td className="centro">{i + 1}</td><td><strong>{NOMBRE_QUIEN[x.quien]}</strong></td><td>{x.que}</td></tr>
                  ))}</tbody>
                </table>
                <h4>Controles</h4><Lista items={p.controles} />
              </div>
            ))}
          </Seccion>
        )}

        {partes.plataforma && (
          <Seccion t={`${num()}. Manual de uso de la plataforma`}>
            <p>La app se abre en el navegador del celular o la computadora con la dirección de GasBol. Cada persona entra con su propio correo y contraseña; nadie comparte usuario. Lo que no se ve en el menú es porque ese rol no tiene permiso.</p>
            {roles.map((r, i) => (
              <div className="manual-puesto" key={r}>
                <h3>{n}.{i + 1} {NOMBRE_ROL[r]}</h3>
                <p className="manual-nota">{PLATAFORMA[r].intro}</p>
                {PLATAFORMA[r].tareas.map((t) => (
                  <div className="manual-tarea" key={t.titulo}><h4>{t.titulo}</h4><Lista items={t.pasos} numerada /></div>
                ))}
              </div>
            ))}
          </Seccion>
        )}
        <div className="manual-pie">{empresa.razon_social || 'GasBol S.R.L.'} · {titulo} · {hoy()}</div>
      </div>
    </>
  )
}

function Seccion({ t, children }: { t: string; children: ReactNode }) {
  return <section className="manual-seccion"><h2>{t}</h2>{children}</section>
}
function Lista({ items, numerada }: { items: string[]; numerada?: boolean }) {
  return numerada ? <ol>{items.map((x) => <li key={x}>{x}</li>)}</ol> : <ul>{items.map((x) => <li key={x}>{x}</li>)}</ul>
}

// ---------- Organigrama de la empresa ----------
function Caja({ x, y, w, h, titulo, sub, fuerte }: { x: number; y: number; w: number; h: number; titulo: string; sub?: string; fuerte?: boolean }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="8" fill={fuerte ? '#fde8eb' : '#ffffff'} stroke={fuerte ? '#c8102e' : '#555'} strokeWidth={fuerte ? 2 : 1.2} />
      <text x={x + w / 2} y={y + (sub ? 22 : h / 2 + 5)} textAnchor="middle" fontSize="13" fontWeight="700" fill="#111">{titulo}</text>
      {sub && <text x={x + w / 2} y={y + 40} textAnchor="middle" fontSize="11" fill="#444">{sub}</text>}
    </g>
  )
}
function OrganigramaEmpresa() {
  const L = 'M', w = 300, c1 = 40, c2 = 420
  const linea = '#555'
  return (
    <svg className="manual-svg" viewBox="0 0 760 470" role="img" aria-label="Organigrama de GasBol">
      <Caja x={230} y={10} w={300} h={50} titulo="Junta de socios" sub="Decisiones grandes, entre los dos" fuerte />
      <Caja x={c1} y={100} w={w} h={56} titulo="Socio administrador" sub="Técnica, personal · sucursal principal" fuerte />
      <Caja x={c2} y={100} w={w} h={56} titulo="Socio administrador" sub="Contabilidad, marketing · Satélite Norte" fuerte />
      <Caja x={c1} y={200} w={w} h={56} titulo="Secretaria" sub="Sucursal Av. Mutualista" />
      <Caja x={c2} y={200} w={w} h={56} titulo="Secretaria" sub="Sucursal Satélite Norte" />
      <Caja x={c1} y={300} w={w} h={56} titulo="Técnicos" sub="Sucursal Av. Mutualista" />
      <Caja x={c2} y={300} w={w} h={56} titulo="Técnicos" sub="Sucursal Satélite Norte" />
      <Caja x={c1} y={400} w={w} h={56} titulo="Ayudantes" sub="Apoyan al técnico de cada orden" />
      <Caja x={c2} y={400} w={w} h={56} titulo="Ayudantes" sub="Apoyan al técnico de cada orden" />
      <g fill="none" stroke={linea} strokeWidth="1.3">
        <path d={`${L}380 60V80H190V100M380 80H570V100`} />
        <path d="M190 156V200M570 156V200M190 256V300M570 256V300M190 356V400M570 356V400" />
        <path d="M340 128H420" strokeDasharray="4 4" />
      </g>
      <text x={380} y={122} textAnchor="middle" fontSize="10.5" fill="#444">se reemplazan</text>
    </svg>
  )
}

// ---------- Organigramas de procedimiento (carriles por rol) ----------
interface Nodo { id: string; carril: RolManual; col: number; t1: string; t2?: string; fuerte?: boolean }
const FLUJO_PRINCIPAL: Nodo[] = [
  { id: 'rec', carril: 'secretaria', col: 0, t1: 'Recibe y abre', t2: 'orden · P-01' },
  { id: 'tra', carril: 'tecnico', col: 1, t1: 'Hace trabajo', t2: 'y repuestos' },
  { id: 'ayu', carril: 'ayudante', col: 1, t1: 'Apoya', t2: 'P-03' },
  { id: 'fac', carril: 'secretaria', col: 2, t1: 'Registra', t2: 'factura · P-05' },
  { id: 'ter', carril: 'tecnico', col: 3, t1: 'Marca', t2: 'terminado' },
  { id: 'cob', carril: 'secretaria', col: 4, t1: 'Cobra y da', t2: 'recibo · P-04' },
  { id: 'cre', carril: 'socio', col: 4, t1: 'Crédito', t2: '(si aplica)' },
  { id: 'ent', carril: 'secretaria', col: 5, t1: 'Entrega', t2: 'vehículo · P-06' },
  { id: 'cie', carril: 'secretaria', col: 6, t1: 'Cierre caja', t2: 'y firma · P-09' },
  { id: 'fir', carril: 'socio', col: 6, t1: 'Revisa y', t2: 'firma cierre', fuerte: true },
]
const FLECHAS_PRINCIPAL: [string, string, boolean?][] = [['rec', 'tra'], ['tra', 'ayu', true], ['tra', 'fac'], ['fac', 'ter'], ['ter', 'cob'], ['cre', 'cob', true], ['cob', 'ent'], ['ent', 'cie'], ['cie', 'fir']]
const FLUJO_COMPRAS: Nodo[] = [
  { id: 'reg', carril: 'secretaria', col: 0, t1: 'Registra', t2: 'la compra' },
  { id: 'apc', carril: 'socio', col: 1, t1: 'Aprueba', t2: 'la compra', fuerte: true },
  { id: 'rcb', carril: 'secretaria', col: 2, t1: 'Recibe', t2: 'mercadería' },
  { id: 'ped', carril: 'secretaria', col: 3, t1: 'Pide', t2: 'el pago' },
  { id: 'app', carril: 'socio', col: 4, t1: 'Aprueba pago', t2: 'elige cuenta', fuerte: true },
  { id: 'aju', carril: 'secretaria', col: 5, t1: 'Pide ajuste', t2: 'inventario' },
  { id: 'apa', carril: 'socio', col: 6, t1: 'Aprueba', t2: 'ajuste, conteo', fuerte: true },
]
const FLECHAS_COMPRAS: [string, string, boolean?][] = [['reg', 'apc'], ['apc', 'rcb'], ['rcb', 'ped'], ['ped', 'app'], ['aju', 'apa']]

function Carriles({ nodos, flechas }: { nodos: Nodo[]; flechas: [string, string, boolean?][] }) {
  const carriles = ROLES_MANUAL.filter((r) => nodos.some((x) => x.carril === r))
  const izq = 92, ancho = 760 - izq - 8, cols = 7, cw = ancho / cols, alto = 70, bw = cw - 12, bh = 44
  const fila = (r: RolManual) => carriles.indexOf(r)
  const pos = (x: Nodo) => ({ x: izq + x.col * cw + 6, y: fila(x.carril) * alto + (alto - bh) / 2 })
  const H = carriles.length * alto
  const por = Object.fromEntries(nodos.map((x) => [x.id, x]))
  return (
    <svg className="manual-svg" viewBox={`0 0 760 ${H + 4}`} role="img" aria-label="Organigrama de procedimiento por rol">
      <defs><marker id="m-flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#444" /></marker></defs>
      {carriles.map((r, i) => (
        <g key={r}>
          <rect x="0" y={i * alto} width="760" height={alto} fill={i % 2 ? '#ffffff' : '#f4f4f4'} stroke="#ccc" />
          <text x="8" y={i * alto + alto / 2 + 4} fontSize="11" fontWeight="700" fill="#111">{NOMBRE_QUIEN[r]}</text>
        </g>
      ))}
      <line x1={izq - 4} x2={izq - 4} y1="0" y2={H} stroke="#bbb" />
      {flechas.map(([a, b, punteada]) => {
        const A = pos(por[a]), B = pos(por[b])
        let d: string
        if (A.y === B.y) d = `M${A.x + bw} ${A.y + bh / 2}H${B.x}`
        else if (A.x === B.x) d = A.y < B.y ? `M${A.x + bw / 2} ${A.y + bh}V${B.y}` : `M${A.x + bw / 2} ${A.y}V${B.y + bh}`
        else { const mx = B.x - 6; d = `M${A.x + bw} ${A.y + bh / 2}H${mx}V${B.y + bh / 2}H${B.x}` }
        return <path key={a + b} d={d} fill="none" stroke="#444" strokeWidth="1.2" strokeDasharray={punteada ? '4 3' : undefined} markerEnd="url(#m-flecha)" />
      })}
      {nodos.map((x) => { const p = pos(x); return (
        <g key={x.id}>
          <rect x={p.x} y={p.y} width={bw} height={bh} rx="7" fill={x.fuerte ? '#fde8eb' : '#fff'} stroke={x.fuerte ? '#c8102e' : '#555'} strokeWidth={x.fuerte ? 1.8 : 1.1} />
          <text x={p.x + bw / 2} y={p.y + 19} textAnchor="middle" fontSize="10" fontWeight="700" fill="#111">{x.t1}</text>
          {x.t2 && <text x={p.x + bw / 2} y={p.y + 33} textAnchor="middle" fontSize="9.5" fill="#333">{x.t2}</text>}
        </g>
      ) })}
    </svg>
  )
}
