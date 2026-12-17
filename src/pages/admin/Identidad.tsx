import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useIdentidad } from '../../hooks/useIdentidad'
import { mensajeError } from '../../lib/formato'
import { USOS, coloresPorUso, contraste, estiloFondo, rgba, subirImagen, textoSobre, urlPublica, type ColorCorp, type Empresa, type UsoColor } from '../../lib/identidad'
import Aviso from '../../components/Aviso'
import ElegirImagen from '../../components/ElegirImagen'
import Icono from '../../components/Icono'

type Pestana = 'datos' | 'logos' | 'colores' | 'fondo'
type Logo = 'logo_principal' | 'logo_horizontal' | 'logo_oscuro'
const LOGOS: { k: Logo; t: string; ayuda: string; oscuro?: boolean }[] = [
  { k: 'logo_principal', t: 'Logotipo principal', ayuda: 'Se usa en los PDF (cierres, reportes, planillas) y en la pantalla de ingreso.' },
  { k: 'logo_horizontal', t: 'Versión horizontal', ayuda: 'Para encabezados anchos. Si no hay, se usa el principal.' },
  { k: 'logo_oscuro', t: 'Versión para fondos oscuros', ayuda: 'Se ve en el menú lateral (fondo oscuro). Si no hay, se muestra el nombre en texto.', oscuro: true },
]
interface ColorEd extends Omit<ColorCorp, 'id'> { id?: string; borrar?: boolean }

export default function Identidad() {
  const { empresa, colores, recargar } = useIdentidad()
  const [p, setP] = useState<Pestana>('datos')
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [d, setD] = useState<Empresa>(empresa)
  const [logos, setLogos] = useState<Partial<Record<Logo, File | null>>>({})
  const [cols, setCols] = useState<ColorEd[]>([])
  const [fondoArch, setFondoArch] = useState<File | null>(null)
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => setD(empresa), [empresa])
  useEffect(() => setCols(colores.map((c) => ({ ...c }))), [colores])
  const ok = (m: string) => { setMsg({ t: 'ok', m }); window.scrollTo(0, 0) }
  const err = (e: unknown) => { setMsg({ t: 'error', m: mensajeError(e) }); window.scrollTo(0, 0) }

  async function guardarEmpresa(cambio: Partial<Empresa>, texto: string) {
    setOcupado(true)
    try {
      const { error } = await supabase.from('empresa').update(cambio).eq('id', 1)
      if (error) throw error
      await recargar(); ok(texto)
    } catch (e) { err(e) } finally { setOcupado(false) }
  }
  async function guardarDatos(e: FormEvent) {
    e.preventDefault()
    const t = (x: string | null) => x?.trim() || null
    await guardarEmpresa({ nombre: d.nombre.trim(), razon_social: t(d.razon_social), nit: t(d.nit), direccion: t(d.direccion), telefono: t(d.telefono),
      correo: t(d.correo), lema: t(d.lema), otros: d.otros.filter((x) => x.etiqueta.trim() && x.valor.trim()) }, 'Datos de la empresa guardados. Ya se usan en los encabezados y documentos.')
  }
  async function guardarLogo(k: Logo) {
    const f = logos[k]; if (!f) return
    setOcupado(true)
    try { const ruta = await subirImagen('empresa', f); setLogos({ ...logos, [k]: null }); await guardarEmpresa({ [k]: ruta }, 'Logotipo guardado.') }
    catch (e) { err(e); setOcupado(false) }
  }
  async function guardarFondo() {
    setOcupado(true)
    try {
      const ruta = fondoArch ? await subirImagen('empresa', fondoArch) : d.fondo
      setFondoArch(null)
      await guardarEmpresa({ fondo: ruta, fondo_ajuste: d.fondo_ajuste, fondo_posicion: d.fondo_posicion }, 'Fondo corporativo guardado.')
    } catch (e) { err(e); setOcupado(false) }
  }
  async function guardarColores() {
    setOcupado(true)
    try {
      for (const c of cols.filter((x) => x.borrar && x.id)) {
        const { error } = await supabase.from('colores_corporativos').delete().eq('id', c.id!); if (error) throw error
      }
      // primero los que dejan un uso, para que otro pueda tomarlo
      const vivos = cols.filter((x) => !x.borrar)
      for (const c of vivos.filter((x) => x.id)) {
        const { error } = await supabase.from('colores_corporativos').update({ uso: null }).eq('id', c.id!); if (error) throw error
      }
      for (const [i, c] of vivos.entries()) {
        const fila = { nombre: c.nombre, hex: c.hex, uso: c.uso || null, orden: i + 1 }
        const { error } = c.id ? await supabase.from('colores_corporativos').update(fila).eq('id', c.id) : await supabase.from('colores_corporativos').insert(fila)
        if (error) throw error
      }
      await recargar(); ok('Colores guardados: ya se ven en toda la app.')
    } catch (e) { err(e); await recargar() } finally { setOcupado(false) }
  }
  const setCol = (i: number, x: Partial<ColorEd>) => setCols(cols.map((c, j) => j === i ? { ...c, ...x } : c))
  const usoRepetido = (u: UsoColor | null) => !!u && u !== 'grafico' && cols.filter((c) => !c.borrar && c.uso === u).length > 1

  // Vista previa con los colores que se están editando (sin guardar)
  const pv = coloresPorUso(cols.filter((c) => !c.borrar && /^#[0-9a-f]{6}$/i.test(c.hex)).map((c, i) => ({ ...c, id: c.id ?? String(i), hex: c.hex.toLowerCase() }) as ColorCorp))
  const avisos = [
    contraste(pv.principal, textoSobre(pv.principal)) < 4.5 && 'El color principal tiene poco contraste con su texto: la app usará el texto más legible, pero conviene un tono más fuerte.',
    contraste(pv.menu, textoSobre(pv.menu)) < 4.5 && 'El color del menú tiene poco contraste con las letras.',
    contraste(pv.encabezados, '#ffffff') < 4.5 && 'El color de los encabezados es claro: la app lo oscurecerá un poco para que se lea sobre los recuadros.',
  ].filter(Boolean) as string[]

  return (
    <>
      <div className="encabezado"><div><h1>Configuración de identidad corporativa</h1><p>Datos de la empresa, logotipos, colores y fondo de pantalla. Solo los socios (administradores) la cambian; todo queda en la auditoría.</p></div></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="pestanas">
        {([['datos', 'Datos de la empresa'], ['logos', 'Logotipos'], ['colores', 'Colores corporativos'], ['fondo', 'Fondo de pantalla']] as [Pestana, string][])
          .map(([k, t]) => <button key={k} className={p === k ? 'activa' : ''} onClick={() => { setMsg(null); setP(k) }}>{t}</button>)}
      </div>

      {p === 'datos' && (
        <form className="tarjeta" onSubmit={guardarDatos} style={{ maxWidth: 860 }}>
          <h2>Datos generales</h2>
          <div className="campos">
            <div className="campo"><label>Nombre comercial *</label><input required value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} /></div>
            <div className="campo"><label>Razón social</label><input value={d.razon_social ?? ''} onChange={(e) => setD({ ...d, razon_social: e.target.value })} /></div>
            <div className="campo"><label>NIT</label><input value={d.nit ?? ''} onChange={(e) => setD({ ...d, nit: e.target.value })} /></div>
            <div className="campo"><label>Celular o teléfono</label><input value={d.telefono ?? ''} onChange={(e) => setD({ ...d, telefono: e.target.value })} /></div>
            <div className="campo"><label>Correo</label><input type="email" value={d.correo ?? ''} onChange={(e) => setD({ ...d, correo: e.target.value })} /></div>
            <div className="campo"><label>Lema o actividad</label><input value={d.lema ?? ''} onChange={(e) => setD({ ...d, lema: e.target.value })} placeholder="Conversión y mantenimiento GNV" /></div>
            <div className="campo ancho"><label>Dirección</label><input value={d.direccion ?? ''} onChange={(e) => setD({ ...d, direccion: e.target.value })} /></div>
          </div>
          <h3 style={{ marginTop: 18 }}>Otros datos</h3>
          <p className="ayuda" style={{ marginTop: 0 }}>Por ejemplo: N° de licencia, registro de la ANH, página web. Aparecen en el pie de los documentos.</p>
          {d.otros.map((x, i) => (
            <div key={i} className="campos" style={{ alignItems: 'end', marginBottom: 6 }}>
              <div className="campo"><label>Dato</label><input value={x.etiqueta} onChange={(e) => setD({ ...d, otros: d.otros.map((y, j) => j === i ? { ...y, etiqueta: e.target.value } : y) })} /></div>
              <div className="campo"><label>Valor</label><input value={x.valor} onChange={(e) => setD({ ...d, otros: d.otros.map((y, j) => j === i ? { ...y, valor: e.target.value } : y) })} /></div>
              <div className="campo"><button type="button" className="sec chico" onClick={() => setD({ ...d, otros: d.otros.filter((_, j) => j !== i) })}>Quitar</button></div>
            </div>
          ))}
          <button type="button" className="sec chico" onClick={() => setD({ ...d, otros: [...d.otros, { etiqueta: '', valor: '' }] })}>+ Otro dato</button>
          <p className="ayuda">Estos datos se usan en los encabezados de los PDF (cierres de caja, rendiciones, planillas y reportes) y en la pantalla de ingreso.</p>
          <div className="acciones"><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar datos'}</button></div>
        </form>
      )}

      {p === 'logos' && (
        <div className="grilla" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' }}>
          {LOGOS.map((l) => (
            <div key={l.k} className="tarjeta" style={{ marginBottom: 0 }}>
              <h2>{l.t}</h2>
              <ElegirImagen actual={urlPublica(empresa[l.k])} oscuro={l.oscuro} alElegir={(f) => setLogos({ ...logos, [l.k]: f })} texto={empresa[l.k] ? 'Reemplazar' : 'Subir logotipo'} />
              <p className="ayuda">{l.ayuda}</p>
              <div className="acciones">
                <button disabled={!logos[l.k] || ocupado} onClick={() => guardarLogo(l.k)}>Guardar</button>
                {empresa[l.k] && <button className="sec" disabled={ocupado} onClick={() => confirm('¿Quitar este logotipo?') && guardarEmpresa({ [l.k]: null }, 'Logotipo quitado.')}>Quitar</button>}
              </div>
            </div>
          ))}
          <p className="ayuda" style={{ gridColumn: '1/-1' }}>PNG, JPG o SVG hasta 5 MB. Se recomienda PNG con fondo transparente o SVG. El logo nunca se deforma: se ajusta al espacio manteniendo sus proporciones. Los SVG se limpian automáticamente (se quitan scripts y enlaces externos).</p>
        </div>
      )}

      {p === 'colores' && (
        <div className="grilla" style={{ gridTemplateColumns: 'minmax(0,1.4fr) minmax(280px,1fr)', alignItems: 'start' }}>
          <div className="tarjeta" style={{ marginBottom: 0 }}>
            <h2>Colores</h2>
            <div className="tabla-env"><table>
              <thead><tr><th>Color</th><th>Código</th><th>Nombre</th><th>Se usa en</th><th></th></tr></thead>
              <tbody>{cols.map((c, i) => (
                <tr key={c.id ?? 'n' + i} className={c.borrar ? 'anulado' : ''}>
                  <td><input type="color" value={/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : '#000000'} onChange={(e) => setCol(i, { hex: e.target.value })} style={{ width: 46, height: 36, padding: 2 }} disabled={c.borrar} /></td>
                  <td><input value={c.hex} onChange={(e) => setCol(i, { hex: e.target.value.startsWith('#') ? e.target.value : '#' + e.target.value })} style={{ width: 96, fontFamily: 'monospace', borderColor: /^#[0-9a-f]{6}$/i.test(c.hex) ? undefined : 'var(--peligro)' }} maxLength={7} disabled={c.borrar} /></td>
                  <td><input value={c.nombre} onChange={(e) => setCol(i, { nombre: e.target.value })} disabled={c.borrar} /></td>
                  <td><select value={c.uso ?? ''} onChange={(e) => setCol(i, { uso: (e.target.value || null) as UsoColor | null })} disabled={c.borrar} style={usoRepetido(c.uso) ? { borderColor: 'var(--peligro)' } : undefined}>
                    <option value="">Sin uso (solo en la paleta)</option>{USOS.map((u) => <option key={u.valor} value={u.valor}>{u.etiqueta}</option>)}</select>
                    {usoRepetido(c.uso) && <div className="ayuda" style={{ color: 'var(--peligro)' }}>Otro color ya tiene este uso</div>}
                    {c.uso && !usoRepetido(c.uso) && <div className="ayuda">{USOS.find((u) => u.valor === c.uso)?.ayuda}</div>}</td>
                  <td>{c.borrar ? <button className="sec chico" onClick={() => setCol(i, { borrar: false })}>Deshacer</button>
                    : <button className="sec chico" onClick={() => c.id ? setCol(i, { borrar: true }) : setCols(cols.filter((_, j) => j !== i))}>Eliminar</button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="acciones">
              <button className="sec" onClick={() => setCols([...cols, { nombre: 'Nuevo color', hex: '#2f6db5', uso: null, orden: cols.length + 1 }])}>+ Agregar color</button>
              <button disabled={ocupado || cols.some((c) => !c.borrar && !/^#[0-9a-f]{6}$/i.test(c.hex)) || cols.some((c) => !c.borrar && usoRepetido(c.uso))} onClick={guardarColores}>{ocupado ? 'Guardando…' : 'Guardar colores'}</button>
              <button className="sec" disabled={ocupado} onClick={() => setCols(colores.map((c) => ({ ...c })))}>Deshacer cambios</button>
            </div>
            <p className="ayuda">Cada uso tiene un solo color (menos "Gráficos", que puede tener varios). Los colores sin uso quedan guardados en la paleta. Si un color no se lee bien sobre los recuadros, la app lo oscurece un poco solo para el texto.</p>
          </div>
          <div className="tarjeta" style={{ marginBottom: 0 }}>
            <h2>Vista previa</h2>
            <div className="muestra" style={{ borderColor: rgba(pv.bordes, 0.8) }}>
              <div className="muestra-menu" style={{ background: pv.menu, color: textoSobre(pv.menu) }}>
                <div style={{ fontWeight: 800 }}>{empresa.nombre}</div>
                <div className="muestra-item" style={{ borderLeftColor: pv.principal }}><Icono n="inicio" tam={15} /> Inicio</div>
                <div className="muestra-item"><Icono n="ordenes" tam={15} /> Órdenes</div>
              </div>
              <div className="muestra-cuerpo">
                <div style={{ color: pv.encabezados, fontWeight: 800, fontSize: 17, display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ color: pv.iconos, display: 'inline-flex' }}><Icono n="finanzas" /></span> Título de pantalla</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0' }}>
                  <span className="btn-muestra" style={{ background: pv.principal, color: textoSobre(pv.principal) }}>Principal</span>
                  <span className="btn-muestra" style={{ background: '#fff', color: pv.secundario, border: '1px solid #ccc' }}>Secundario</span>
                  <span className="btn-muestra" style={{ background: pv.peligro, color: textoSobre(pv.peligro) }}>Anular</span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <span className="chip" style={{ background: rgba(pv.exito, 0.15), color: pv.exito }}>Pagado</span>
                  <span className="chip" style={{ background: rgba(pv.aviso, 0.15), color: pv.aviso }}>Pendiente</span>
                  <span className="chip" style={{ background: rgba(pv.peligro, 0.12), color: pv.peligro }}>Vencido</span>
                  <span className="chip" style={{ background: pv.destacado, color: textoSobre(pv.destacado) }}>Destacado</span>
                </div>
                <div style={{ marginTop: 12 }}>
                  {[70, 45, 90].map((w, i) => <div key={i} style={{ height: 10, width: w + '%', borderRadius: 5, marginBottom: 5, background: cols.filter((c) => !c.borrar && c.uso === 'grafico')[i]?.hex ?? pv.grafico }} />)}
                </div>
              </div>
            </div>
            <table style={{ marginTop: 10 }}><tbody>
              {([['Botón principal', pv.principal, textoSobre(pv.principal)], ['Menú', pv.menu, textoSobre(pv.menu)], ['Encabezados', '#ffffff', pv.encabezados], ['Botón de peligro', pv.peligro, textoSobre(pv.peligro)]] as [string, string, string][]).map(([t, f, x]) => {
                const r = contraste(f, x)
                return <tr key={t}><td>{t}</td><td className="num">{r.toFixed(1)} : 1</td><td>{r >= 4.5 ? <span className="chip verde">Se lee bien</span> : r >= 3 ? <span className="chip amarillo">Justo</span> : <span className="chip rojo">Poco contraste</span>}</td></tr>
              })}
            </tbody></table>
            {avisos.map((a) => <p key={a} className="ayuda" style={{ color: 'var(--amarillo)' }}>{a}</p>)}
          </div>
        </div>
      )}

      {p === 'fondo' && (
        <div className="grilla" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', alignItems: 'start' }}>
          <div className="tarjeta" style={{ marginBottom: 0 }}>
            <h2>Fondo corporativo</h2>
            <ElegirImagen actual={urlPublica(empresa.fondo)} alElegir={setFondoArch} ajuste="cover" alto={160} texto={empresa.fondo ? 'Reemplazar imagen' : 'Subir imagen'} />
            <div className="campos" style={{ marginTop: 10 }}>
              <div className="campo"><label>Cómo se acomoda</label><select value={d.fondo_ajuste} onChange={(e) => setD({ ...d, fondo_ajuste: e.target.value as 'cover' })}>
                <option value="cover">Cubrir toda la pantalla</option><option value="contain">Mostrar la imagen completa</option><option value="auto">Tamaño original (posicionar)</option></select></div>
              <div className="campo"><label>Posición</label><select value={d.fondo_posicion} onChange={(e) => setD({ ...d, fondo_posicion: e.target.value as 'center' })}>
                <option value="center">Centro</option><option value="top">Arriba</option><option value="bottom">Abajo</option><option value="left">Izquierda</option><option value="right">Derecha</option></select></div>
            </div>
            <div className="acciones">
              <button disabled={ocupado || (!fondoArch && !empresa.fondo)} onClick={guardarFondo}>{ocupado ? 'Guardando…' : 'Guardar fondo'}</button>
              {empresa.fondo && <button className="sec" disabled={ocupado} onClick={() => confirm('¿Quitar el fondo corporativo?') && guardarEmpresa({ fondo: null }, 'Fondo quitado.')}>Quitar fondo</button>}
            </div>
            <p className="ayuda">Se ve detrás de todas las pantallas para quienes no eligieron un fondo propio. Los recuadros semitransparentes mantienen las letras legibles. Se recomienda una imagen de 1920 × 1080 o más grande.</p>
          </div>
          <div className="tarjeta" style={{ marginBottom: 0 }}>
            <h2>Así se ve</h2>
            <div className="muestra-fondo" style={estiloFondo(fondoArch ? URL.createObjectURL(fondoArch) : urlPublica(empresa.fondo), d.fondo_ajuste, d.fondo_posicion)}>
              <div className="vidrio" style={{ padding: 14, borderRadius: 12, maxWidth: 260 }}>
                <strong>Recuadro de ejemplo</strong><div className="ayuda">Fondo semitransparente 50 %</div>
                <div style={{ fontSize: 22, fontWeight: 800, marginTop: 6 }}>Bs 12.800,00</div>
                <button style={{ marginTop: 8 }} type="button">Botón</button>
              </div>
            </div>
            <p className="ayuda">Cada usuario puede elegir su propio fondo en <strong>Mi cuenta</strong>. En Usuarios, un socio puede devolver a alguien al fondo de la empresa.</p>
          </div>
        </div>
      )}
    </>
  )
}
