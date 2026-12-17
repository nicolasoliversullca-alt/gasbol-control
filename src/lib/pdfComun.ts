import { identidadActual, urlPublica } from './identidad'
import type { jsPDF } from 'jspdf'

/** Partes comunes de los reportes PDF de GasBol: logo, encabezado, firmas y pie de página */

export const ROJO: [number, number, number] = [200, 16, 46]
export const NEGRO: [number, number, number] = [17, 17, 17]
export const GRIS: [number, number, number] = [110, 110, 110]
export const VERDE: [number, number, number] = [197, 224, 180]
export const CELESTE: [number, number, number] = [221, 233, 246]
export const DURAZNO: [number, number, number] = [251, 228, 214]
export const M = 15 // margen en mm

export const bs = (n: number | null | undefined) =>
  'Bs ' + Number(n ?? 0).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const hora = (f: string | null) =>
  f ? new Date(f).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' }) : ''
export const fechaHora = (f: string | null) =>
  f ? new Date(f).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' }) : ''
export const fechaCorta = (f: string | null) =>
  f ? new Date(f).toLocaleDateString('es-BO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''
export const finTabla = (doc: jsPDF) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY

/** Lee una imagen (URL) como dataURL; devuelve null si no se puede */
export async function imagenComoDataUrl(url: string): Promise<{ data: string; w: number; h: number; tipo: string } | null> {
  try {
    const r = await fetch(url, { cache: 'force-cache' })
    const ct = r.headers.get('content-type') ?? ''
    if (!r.ok || !ct.startsWith('image')) return null
    const blob = await r.blob()
    let data = await new Promise<string>((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result as string); fr.readAsDataURL(blob) })
    const im = await new Promise<HTMLImageElement | null>((ok) => { const x = new Image(); x.onload = () => ok(x); x.onerror = () => ok(null); x.src = data })
    if (!im) return null
    let w = im.naturalWidth || 600, h = im.naturalHeight || 200, tipo = ct.includes('png') ? 'PNG' : 'JPEG'
    if (ct.includes('svg')) {
      // el PDF no acepta SVG: se dibuja en alta resolución como PNG
      const k = 1200 / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k)
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h
      cv.getContext('2d')!.drawImage(im, 0, 0, w, h); data = cv.toDataURL('image/png'); tipo = 'PNG'
    }
    return { data, w, h, tipo }
  } catch { return null }
}

/** Logo que subió el administrador (Identidad corporativa); si no hay, /logo-gasbol.png; si tampoco, null (se dibuja en texto) */
export async function cargarLogo() {
  const e = identidadActual.empresa
  const url = urlPublica(e.logo_principal ?? e.logo_horizontal)
  return (url && await imagenComoDataUrl(url)) || imagenComoDataUrl('/logo-gasbol.png')
}
/** Datos de la empresa para el encabezado (NIT, dirección, teléfono) */
export const datosEmpresa = () => {
  const e = identidadActual.empresa
  return [e.razon_social ?? e.nombre, e.nit && `NIT ${e.nit}`, e.direccion, e.telefono && `Tel. ${e.telefono}`].filter(Boolean).join(' · ')
}

/** Encabezado: logo a la izquierda, título y datos a la derecha, línea roja. Devuelve la altura (y) donde seguir. */
export function encabezado(doc: jsPDF, logo: { data: string; w: number; h: number; tipo: string } | null, titulo: string, lineas: string[]): number {
  const W = doc.internal.pageSize.getWidth()
  const e = identidadActual.empresa
  if (logo) {
    // sin deformar: se ajusta a un recuadro de 55 × 16 mm manteniendo la proporción
    let alto = 16, ancho = (logo.w / logo.h) * alto
    if (ancho > 55) { ancho = 55; alto = (logo.h / logo.w) * ancho }
    doc.addImage(logo.data, logo.tipo, M, 10, ancho, alto, undefined, 'FAST')
  } else if (/^gasbol/i.test(e.nombre)) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(24)
    doc.setTextColor(...ROJO); doc.text(e.nombre.slice(0, 3), M, 20)
    doc.setTextColor(...NEGRO); doc.text(e.nombre.slice(3), M + doc.getTextWidth(e.nombre.slice(0, 3)), 20)
  } else {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...NEGRO); doc.text(e.nombre, M, 20)
  }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRIS)
  const dat = doc.splitTextToSize(datosEmpresa() + (e.lema ? ' · ' + e.lema : ''), 95) as string[]
  dat.slice(0, 2).forEach((l, i) => doc.text(l, M, 30 + i * 3.4))
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...NEGRO)
  doc.text(titulo, W - M, 15, { align: 'right' })
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10)
  lineas.forEach((l, i) => doc.text(l, W - M, 21 + i * 5, { align: 'right' }))
  const yLinea = Math.max(37, 21 + lineas.length * 5)
  doc.setDrawColor(...ROJO); doc.setLineWidth(0.8); doc.line(M, yLinea, W - M, yLinea)
  return yLinea + 6
}

/** Aviso en franja amarilla bajo el encabezado */
export function aviso(doc: jsPDF, y: number, texto: string): number {
  const W = doc.internal.pageSize.getWidth()
  doc.setFillColor(255, 243, 214); doc.roundedRect(M, y - 3, W - 2 * M, 8, 2, 2, 'F')
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(150, 90, 0)
  doc.text(texto, W / 2, y + 2.5, { align: 'center' })
  return y + 10
}

export function subtitulo(doc: jsPDF, y: number, texto: string): number {
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...NEGRO)
  doc.text(texto, M, y)
  return y + 2
}

export interface Firmante { titulo: string; nombre: string; rol: string; cuando?: string | null; nota?: string }

/** Firmas al pie de la última página (2 columnas). Si no entran, pasan a una hoja nueva. */
export function firmas(doc: jsPDF, yDesde: number, f: [Firmante, Firmante]) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight()
  const alto = 33, limite = H - 13
  let y = yDesde
  if (y + alto > limite) { doc.addPage(); y = 30 }
  y = Math.max(y, limite - alto)
  const colW = (W - 2 * M - 20) / 2
  f.forEach((x, i) => {
    const cx = M + i * (colW + 20)
    doc.setDrawColor(...NEGRO); doc.setLineWidth(0.3); doc.line(cx, y + 18, cx + colW, y + 18)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...NEGRO)
    doc.text(x.nombre || ' ', cx + colW / 2, y + 23, { align: 'center' })
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GRIS)
    doc.text(`${x.titulo} · ${x.rol}`, cx + colW / 2, y + 27.5, { align: 'center' })
    const n = x.nota ?? (x.cuando ? `Firmado en la app: ${fechaHora(x.cuando)}` : 'Firma y aclaración')
    doc.text(n, cx + colW / 2, y + 31.5, { align: 'center' })
  })
}

/** Pie de página con texto y "Página X de Y" en todas las hojas */
export function pie(doc: jsPDF, texto: string) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight()
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRIS)
    const nombre = identidadActual.empresa.razon_social ?? identidadActual.empresa.nombre
    const extra = identidadActual.empresa.otros.map((o) => `${o.etiqueta}: ${o.valor}`).join(' · ')
    doc.text(`${texto.replace(/^GasBol S\.R\.L\./, nombre)}${extra ? ' · ' + extra : ''} · Generado el ${fechaHora(new Date().toISOString())}`, M, H - 8)
    doc.text(`Página ${i} de ${n}`, W - M, H - 8, { align: 'right' })
  }
}
