import { useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
// la librería de Excel se descarga solo al importar un archivo
let XLSX: typeof import('xlsx')
import { supabase } from '../lib/supabase'
import { mensajeError, normalizarPlaca, normalizarWhatsapp } from '../lib/formato'
import { useCatalogos } from '../hooks/useCatalogos'
import { useAuth } from '../hooks/useAuth'
import Aviso from '../components/Aviso'

interface Fila {
  fila: number
  nombre: string; whatsapp: string; origen: string; tipo: string; placa: string
  tipo_kit: string; fecha_conversion: string; ult_mantenimiento: string
  cil1_tamano: string; cil1_nro: string; cil1_ult: string
  cil2_tamano: string; cil2_nro: string; cil2_ult: string
  sucursal: string; observaciones: string
  problema?: string
}

// Encabezados de la plantilla → campo
const COLUMNAS: Record<string, keyof Fila> = {
  'nombre completo': 'nombre', 'whatsapp': 'whatsapp', 'cómo nos conoció': 'origen', 'tipo de cliente': 'tipo',
  'placa': 'placa', 'tipo de kit': 'tipo_kit',
  'fecha de conversión': 'fecha_conversion', 'último mantenimiento': 'ult_mantenimiento',
  'cilindro 1 - tamaño': 'cil1_tamano', 'cilindro 1 - n°': 'cil1_nro', 'cilindro 1 - última recalificación': 'cil1_ult',
  'cilindro 2 - tamaño': 'cil2_tamano', 'cilindro 2 - n°': 'cil2_nro', 'cilindro 2 - última recalificación': 'cil2_ult',
  'sucursal': 'sucursal', 'observaciones': 'observaciones',
}
const limpiarEncabezado = (s: string) => s.toLowerCase().replace('*', '').trim()

function aFecha(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (v instanceof Date) {
    const z = new Date(v.getTime() - v.getTimezoneOffset() * 60000)
    return z.toISOString().slice(0, 10)
  }
  if (typeof v === 'number') { // número de serie de Excel
    const d = XLSX.SSF.parse_date_code(v)
    return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : ''
  }
  const m = String(v).trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/) // dd/mm/aaaa
  if (m) {
    const a = m[3].length === 2 ? '20' + m[3] : m[3]
    return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(String(v))) return String(v).slice(0, 10)
  return 'X'
}

/** Busca el valor en su lista: igual (sin importar mayúsculas) o, si no, por el número (ej. "60" → "60 litros", "5ta" → "5.ª generación") */
function enLista(v: string, lista: string[]): string {
  if (!v) return ''
  const limpio = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').trim()
  const igual = lista.find((x) => limpio(x) === limpio(v))
  if (igual) return igual
  const num = v.match(/\d+/)?.[0]
  if (num) {
    const porNumero = lista.filter((x) => x.match(/\d+/)?.[0] === num)
    if (porNumero.length === 1) return porNumero[0]
  }
  return 'X'
}

export default function ImportarClientes() {
  const { listas } = useCatalogos()
  const { puede } = useAuth()
  const [filas, setFilas] = useState<Fila[]>([])
  const [archivo, setArchivo] = useState('')
  const [error, setError] = useState('')
  const [importando, setImportando] = useState(false)
  const [avance, setAvance] = useState(0)
  const [resultado, setResultado] = useState<{ creados: number; actualizados: number; errores: { fila: number; placa: string; error: string }[] } | null>(null)

  async function leer(e: ChangeEvent<HTMLInputElement>) {
    setError(''); setResultado(null); setFilas([])
    const f = e.target.files?.[0]
    if (!f) return
    setArchivo(f.name)
    try {
      // límite de tamaño: protege contra archivos dañados o maliciosos (la librería de Excel tiene fallas conocidas con ellos)
      if (f.size > 5 * 1024 * 1024) throw new Error('El archivo pesa más de 5 MB. Guarda solo la hoja con los datos y vuelve a intentarlo.')
      XLSX = await import('xlsx')
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false })
      const hoja = wb.Sheets['Clientes'] ?? wb.Sheets[wb.SheetNames[0]]
      const matriz = XLSX.utils.sheet_to_json<unknown[]>(hoja, { header: 1, defval: '', raw: true })
      if (!matriz.length) throw new Error('El archivo está vacío.')
      const enc = (matriz[0] as unknown[]).map((h) => COLUMNAS[limpiarEncabezado(String(h))])
      if (!enc.includes('placa') || !enc.includes('nombre') || !enc.includes('whatsapp')) {
        throw new Error('No encontré las columnas "Nombre completo", "WhatsApp" y "Placa". Usa la plantilla GasBol sin cambiar los títulos.')
      }
      const salida: Fila[] = []
      matriz.slice(1).forEach((r, i) => {
        const o: Record<string, unknown> = {}
        enc.forEach((campo, j) => { if (campo) o[campo] = (r as unknown[])[j] })
        const t = (k: string) => (o[k] === undefined || o[k] === null ? '' : String(o[k]).trim())
        if (!t('nombre') && !t('placa') && !t('whatsapp')) return // fila vacía
        if (t('nombre').toUpperCase().startsWith('EJEMPLO')) return // fila de ejemplo
        const fila: Fila = {
          fila: i + 2,
          nombre: t('nombre'), whatsapp: normalizarWhatsapp(t('whatsapp')), origen: enLista(t('origen'), listas.origen),
          tipo: enLista(t('tipo'), listas.tipo_cliente),
          placa: normalizarPlaca(t('placa')), tipo_kit: enLista(t('tipo_kit'), listas.tipo_kit),
          fecha_conversion: aFecha(o.fecha_conversion), ult_mantenimiento: aFecha(o.ult_mantenimiento),
          cil1_tamano: enLista(t('cil1_tamano'), listas.tamano_cilindro), cil1_nro: t('cil1_nro'), cil1_ult: aFecha(o.cil1_ult),
          cil2_tamano: enLista(t('cil2_tamano'), listas.tamano_cilindro), cil2_nro: t('cil2_nro'), cil2_ult: aFecha(o.cil2_ult),
          sucursal: t('sucursal'), observaciones: t('observaciones'),
        }
        const p: string[] = []
        if (!fila.nombre) p.push('falta nombre')
        if (fila.whatsapp.length < 8) p.push('WhatsApp incompleto')
        if (!fila.placa) p.push('falta placa')
        const fuera = (campo: string, original: string, nombre: string) => campo === 'X' && p.push(`${nombre} "${original}" no está en la lista`)
        fuera(fila.origen, t('origen'), 'cómo nos conoció')
        fuera(fila.tipo, t('tipo'), 'tipo de cliente')
        fuera(fila.tipo_kit, t('tipo_kit'), 'tipo de kit')
        fuera(fila.cil1_tamano, t('cil1_tamano'), 'tamaño del cilindro 1')
        fuera(fila.cil2_tamano, t('cil2_tamano'), 'tamaño del cilindro 2')
        if ([fila.fecha_conversion, fila.ult_mantenimiento, fila.cil1_ult, fila.cil2_ult].includes('X')) p.push('fecha no válida')
        if (p.length) fila.problema = p.join(', ')
        salida.push(fila)
      })
      // placas repetidas dentro del mismo archivo
      const vistas = new Map<string, number>()
      salida.forEach((f) => {
        if (!f.placa) return
        if (vistas.has(f.placa)) f.problema = [f.problema, `placa repetida (fila ${vistas.get(f.placa)})`].filter(Boolean).join(', ')
        else vistas.set(f.placa, f.fila)
      })
      setFilas(salida)
    } catch (err) {
      setError(mensajeError(err))
    }
    e.target.value = ''
  }

  const buenas = filas.filter((f) => !f.problema)
  const malas = filas.filter((f) => f.problema)

  async function importar() {
    setImportando(true); setError(''); setAvance(0)
    const total = { creados: 0, actualizados: 0, errores: [] as { fila: number; placa: string; error: string }[] }
    try {
      const TAM = 200
      for (let i = 0; i < buenas.length; i += TAM) {
        const lote = buenas.slice(i, i + TAM).map(({ problema: _p, ...resto }) => resto)
        const { data, error } = await supabase.rpc('importar_clientes', { filas: lote })
        if (error) throw error
        total.creados += data.creados; total.actualizados += data.actualizados; total.errores.push(...data.errores)
        setAvance(Math.min(i + TAM, buenas.length))
      }
      setResultado(total); setFilas([])
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setImportando(false)
    }
  }

  if (!puede('vehiculos', 'editar')) return <div className="tarjeta"><h2>Sin permiso</h2><p>Tu usuario solo puede ver Clientes y vehículos.</p><Link to="/vehiculos">Volver</Link></div>

  return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/vehiculos">← Clientes y vehículos</Link></p>
      <div className="encabezado">
        <div><h1>Importar clientes desde Excel</h1><p>Una fila por vehículo. Si la placa ya existe, se actualizan sus datos.</p></div>
        <a className="boton sec" href="/plantilla_clientes_gasbol.xlsx" download>Descargar plantilla</a>
      </div>

      <div className="tarjeta">
        <label htmlFor="arch">Elige el archivo Excel lleno</label>
        <input id="arch" type="file" accept=".xlsx,.xls,.xlsm,.csv" onChange={leer} disabled={importando || !listas.tipo_kit.length} />
        {archivo && <p className="ayuda">Archivo: {archivo}</p>}
      </div>

      <Aviso tipo="error">{error}</Aviso>

      {resultado && (
        <Aviso tipo={resultado.errores.length ? 'info' : 'ok'}>
          Importación terminada: <strong>{resultado.creados}</strong> vehículos nuevos y <strong>{resultado.actualizados}</strong> actualizados.
          {resultado.errores.length > 0 && <> {resultado.errores.length} fila(s) no se pudieron cargar:
            <ul>{resultado.errores.map((e) => <li key={e.fila}>Fila {e.fila} ({e.placa}): {mensajeError({ message: e.error })}</li>)}</ul></>}
        </Aviso>
      )}

      <Aviso tipo="info">Los valores de "Cómo nos conoció", "Tipo de cliente", "Tipo de kit" y "Tamaño de cilindro" deben existir en <strong>Configuración → Listas</strong>. Si falta alguno, un socio lo agrega allí y vuelves a subir el archivo.</Aviso>

      {filas.length > 0 && (
        <>
          <div className="tarjeta">
            <p style={{ margin: 0 }}>
              Se leyeron <strong>{filas.length}</strong> filas: <span className="chip verde">{buenas.length} listas</span>{' '}
              {malas.length > 0 && <span className="chip rojo">{malas.length} con problemas (no se importan)</span>}
            </p>
            <div className="acciones">
              <button onClick={importar} disabled={importando || !buenas.length}>
                {importando ? `Importando… ${avance}/${buenas.length}` : `Importar ${buenas.length} filas`}
              </button>
              <button className="sec" onClick={() => setFilas([])} disabled={importando}>Cancelar</button>
            </div>
          </div>
          <div className="tabla-env">
            <table>
              <thead><tr><th>Fila</th><th>Estado</th><th>Nombre</th><th>WhatsApp</th><th>Placa</th><th>Kit</th><th>Conversión</th><th>Últ. mant.</th><th>Cilindro 1</th><th>Cilindro 2</th><th>Sucursal</th></tr></thead>
              <tbody>
                {[...malas, ...buenas].slice(0, 500).map((f) => (
                  <tr key={f.fila}>
                    <td>{f.fila}</td>
                    <td>{f.problema ? <span className="chip rojo">{f.problema}</span> : <span className="chip verde">OK</span>}</td>
                    <td>{f.nombre}</td><td>{f.whatsapp}</td><td><strong>{f.placa}</strong></td>
                    <td>{f.tipo_kit}</td>
                    <td>{f.fecha_conversion}</td><td>{f.ult_mantenimiento}</td>
                    <td>{[f.cil1_tamano, f.cil1_ult && `recal. ${f.cil1_ult}`].filter(Boolean).join(' · ')}</td>
                    <td>{[f.cil2_tamano, f.cil2_ult && `recal. ${f.cil2_ult}`].filter(Boolean).join(' · ')}</td><td>{f.sucursal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filas.length > 500 && <p className="ayuda">Se muestran las primeras 500 filas.</p>}
        </>
      )}
    </>
  )
}
