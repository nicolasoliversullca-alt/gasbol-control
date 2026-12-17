import { supabase } from './supabase'

export type UsoColor = 'principal' | 'secundario' | 'menu' | 'encabezados' | 'iconos' | 'bordes' | 'destacado' | 'exito' | 'aviso' | 'peligro' | 'grafico'
export const USOS: { valor: UsoColor; etiqueta: string; ayuda: string }[] = [
  { valor: 'principal', etiqueta: 'Principal', ayuda: 'Botones principales, enlaces y pestaña activa' },
  { valor: 'secundario', etiqueta: 'Secundario', ayuda: 'Texto de los botones secundarios' },
  { valor: 'menu', etiqueta: 'Menú', ayuda: 'Fondo del menú lateral y de la barra del celular' },
  { valor: 'encabezados', etiqueta: 'Encabezados', ayuda: 'Títulos de las pantallas y de los recuadros' },
  { valor: 'iconos', etiqueta: 'Iconos', ayuda: 'Iconos de los títulos y recuadros' },
  { valor: 'bordes', etiqueta: 'Bordes', ayuda: 'Borde de recuadros y campos' },
  { valor: 'destacado', etiqueta: 'Destacado', ayuda: 'Etiquetas destacadas e indicadores' },
  { valor: 'exito', etiqueta: 'Éxito', ayuda: 'Mensajes y estados correctos (pagado, aprobado)' },
  { valor: 'aviso', etiqueta: 'Aviso', ayuda: 'Estados pendientes o por revisar' },
  { valor: 'peligro', etiqueta: 'Peligro', ayuda: 'Botones de anular, errores y vencidos' },
  { valor: 'grafico', etiqueta: 'Gráficos', ayuda: 'Barras e indicadores (se pueden poner varios)' },
]

export interface ColorCorp { id: string; nombre: string; hex: string; uso: UsoColor | null; orden: number }
export interface DatoExtra { etiqueta: string; valor: string }
export interface Empresa {
  id: number; nombre: string; razon_social: string | null; nit: string | null; direccion: string | null; telefono: string | null; correo: string | null
  lema: string | null; otros: DatoExtra[]; logo_principal: string | null; logo_horizontal: string | null; logo_oscuro: string | null
  fondo: string | null; fondo_ajuste: 'cover' | 'contain' | 'auto'; fondo_posicion: 'center' | 'top' | 'bottom' | 'left' | 'right'
}

export const EMPRESA_INICIAL: Empresa = {
  id: 1, nombre: 'GasBol', razon_social: 'GasBol S.R.L.', nit: null, direccion: null, telefono: null, correo: null, lema: 'Conversión y mantenimiento GNV',
  otros: [], logo_principal: null, logo_horizontal: null, logo_oscuro: null, fondo: null, fondo_ajuste: 'cover', fondo_posicion: 'center',
}
export const COLORES_INICIALES: Record<string, string> = {
  principal: '#c8102e', secundario: '#2b2b2b', menu: '#111111', encabezados: '#1d1d1d', iconos: '#c8102e', bordes: '#ffffff',
  destacado: '#111111', exito: '#1e7d32', aviso: '#b26a00', peligro: '#9e0c24', grafico: '#2f6db5',
}

/** Datos actuales (los usan también los PDF, que no son pantallas) */
export const identidadActual: { empresa: Empresa; colores: ColorCorp[] } = { empresa: EMPRESA_INICIAL, colores: [] }

export const urlPublica = (ruta: string | null | undefined) => ruta ? supabase.storage.from('identidad').getPublicUrl(ruta).data.publicUrl : null

// ---------------- Colores y contraste ----------------
const hexARgb = (h: string) => { const x = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) as [number, number, number] }
const rgbAHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
export function luminancia(h: string) {
  return hexARgb(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
    .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0)
}
export function contraste(a: string, b: string) { const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
export const mezclar = (a: string, b: string, t: number) => { const [x, y] = [hexARgb(a), hexARgb(b)]; return rgbAHex(...(x.map((v, i) => v + (y[i] - v) * t) as [number, number, number])) }
export const oscurecer = (h: string, t: number) => mezclar(h, '#000000', t)
export const aclarar = (h: string, t: number) => mezclar(h, '#ffffff', t)
/** Texto legible sobre un fondo de color: blanco o casi negro */
export const textoSobre = (fondo: string) => contraste(fondo, '#ffffff') >= contraste(fondo, '#111111') ? '#ffffff' : '#111111'
/** Si el color no se lee como texto sobre blanco, lo oscurece hasta que se lea (contraste 4.5) */
export function legibleSobreBlanco(h: string, min = 4.5) {
  let c = h; for (let i = 0; i < 20 && contraste(c, '#ffffff') < min; i++) c = oscurecer(c, 0.1)
  return c
}
export const rgba = (h: string, a: number) => { const [r, g, b] = hexARgb(h); return `rgba(${r},${g},${b},${a})` }

export function coloresPorUso(colores: ColorCorp[]): Record<string, string> {
  const r: Record<string, string> = { ...COLORES_INICIALES }
  // si cambian el principal y no hay color de iconos, los iconos siguen al principal
  const p = colores.find((c) => c.uso === 'principal'); if (p) r.iconos = p.hex
  colores.filter((c) => c.uso && c.uso !== 'grafico').forEach((c) => { r[c.uso!] = c.hex })
  const g = colores.filter((c) => c.uso === 'grafico'); if (g.length) r.grafico = g[0].hex
  return r
}

/** Aplica los colores a toda la app (variables CSS). Asegura contraste entre fondos y textos. */
export function aplicarColores(colores: ColorCorp[], raiz: HTMLElement = document.documentElement) {
  const c = coloresPorUso(colores)
  const set = (k: string, v: string) => raiz.style.setProperty(k, v)
  set('--rojo', legibleSobreBlanco(c.principal, 3))
  set('--principal', c.principal)
  set('--rojo-osc', oscurecer(c.principal, 0.22))
  set('--principal-claro', aclarar(c.principal, 0.18))
  set('--sobre-principal', textoSobre(c.principal))
  set('--secundario', legibleSobreBlanco(c.secundario))
  set('--menu', c.menu)
  set('--sobre-menu', textoSobre(c.menu))
  set('--menu-50', rgba(c.menu, 0.5))
  // el vidrio del menú oscurece (o aclara) lo que tiene detrás para que las letras se lean
  set('--filtro-menu', textoSobre(c.menu) === '#ffffff' ? 'blur(20px) saturate(1.3) brightness(.42)' : 'blur(20px) saturate(1.2) brightness(1.6)')
  set('--sobre-menu-suave', textoSobre(c.menu) === '#ffffff' ? 'rgba(255,255,255,.62)' : 'rgba(0,0,0,.55)')
  set('--principal-sombra', rgba(oscurecer(c.principal, 0.35), 0.9))
  set('--peligro-osc', oscurecer(c.peligro, 0.25))
  set('--principal-tinte', rgba(c.principal, 0.08))
  set('--negro', legibleSobreBlanco(c.destacado, 7))
  set('--destacado', c.destacado)
  set('--sobre-destacado', textoSobre(c.destacado))
  set('--encabezado', legibleSobreBlanco(c.encabezados, 7))
  set('--icono', legibleSobreBlanco(c.iconos, 3))
  set('--borde-vidrio', rgba(c.bordes, 0.7))
  set('--verde', legibleSobreBlanco(c.exito))
  set('--amarillo', legibleSobreBlanco(c.aviso))
  set('--peligro', legibleSobreBlanco(c.peligro))
  set('--sobre-peligro', textoSobre(c.peligro))
  set('--grafico', c.grafico)
  colores.filter((x) => x.uso === 'grafico').forEach((x, i) => set(`--grafico-${i + 1}`, x.hex))
}

// ---------------- Imágenes ----------------
export const TIPOS_IMAGEN = ['image/png', 'image/jpeg', 'image/svg+xml']
export const MAX_IMAGEN = 5 * 1024 * 1024

/** Limpia un SVG: quita scripts, eventos (onclick…), enlaces externos y objetos incrustados */
export async function svgSeguro(f: File): Promise<File> {
  const texto = await f.text()
  const doc = new DOMParser().parseFromString(texto, 'image/svg+xml')
  if (doc.querySelector('parsererror') || doc.documentElement.nodeName.toLowerCase() !== 'svg') throw new Error('El archivo SVG no es válido')
  doc.querySelectorAll('script, foreignObject, iframe, embed, object, audio, video, use[href^="http"], use[*|href^="http"]').forEach((n) => n.remove())
  doc.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) {
      const n = a.name.toLowerCase(), v = a.value.trim().toLowerCase()
      if (n.startsWith('on')) el.removeAttribute(a.name)
      else if ((n === 'href' || n.endsWith(':href') || n === 'src') && !v.startsWith('#') && !v.startsWith('data:image/')) el.removeAttribute(a.name)
      else if (n === 'style' && /(url\s*\(\s*['"]?\s*(https?:|javascript:)|expression\s*\()/.test(v)) el.removeAttribute(a.name)
    }
  })
  doc.querySelectorAll('style').forEach((st) => { st.textContent = (st.textContent ?? '').replace(/@import[^;]+;/gi, '').replace(/url\s*\(\s*['"]?\s*(https?:|javascript:)[^)]*\)/gi, 'none') })
  const limpio = new XMLSerializer().serializeToString(doc)
  return new File([limpio], f.name.replace(/\.svg$/i, '') + '.svg', { type: 'image/svg+xml' })
}

/** Revisa tipo y tamaño; limpia los SVG */
export async function prepararImagen(f: File): Promise<File> {
  const tipo = f.type || (/\.svg$/i.test(f.name) ? 'image/svg+xml' : '')
  if (!TIPOS_IMAGEN.includes(tipo)) throw new Error('Solo se aceptan imágenes PNG, JPG o SVG')
  if (f.size > MAX_IMAGEN) throw new Error('La imagen pesa más de 5 MB: usa una más liviana')
  return tipo === 'image/svg+xml' ? svgSeguro(f) : f
}

/** Sube a "identidad/<carpeta>/..." y devuelve la ruta */
export async function subirImagen(carpeta: string, f: File): Promise<string> {
  const lista = await prepararImagen(f)
  const ext = lista.type === 'image/svg+xml' ? 'svg' : lista.type === 'image/png' ? 'png' : 'jpg'
  const ruta = `${carpeta}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('identidad').upload(ruta, lista, { contentType: lista.type, upsert: false })
  if (error) throw error
  return ruta
}

export function estiloFondo(url: string | null, ajuste: string = 'cover', posicion: string = 'center'): Record<string, string> {
  if (!url) return {}
  return { backgroundImage: `url("${url}")`, backgroundSize: ajuste, backgroundPosition: posicion, backgroundRepeat: ajuste === 'auto' ? 'no-repeat' : 'no-repeat', backgroundAttachment: 'fixed' }
}
