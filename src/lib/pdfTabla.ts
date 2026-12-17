import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { M, NEGRO, cargarLogo, encabezado, finTabla, pie, subtitulo } from './pdfComun'

export interface SeccionPdf { titulo?: string; columnas: string[]; filas: (string | number)[][]; total?: (string | number)[]; negritas?: number[]; izquierda?: number }
// jsPDF no tiene el signo menos tipográfico
const txt = (x: string | number) => String(x).replace(/\u2212/g, '-')

/** PDF genérico de reporte: encabezado GasBol, una o varias tablas y pie con página */
export async function descargarPdfReporte(nombre: string, titulo: string, lineas: string[], secciones: SeccionPdf[], nota?: string, horizontal = false) {
  const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: horizontal ? 'landscape' : 'portrait' })
  const logo = await cargarLogo()
  let y = encabezado(doc, logo, txt(titulo), lineas.map(txt))
  for (const s of secciones) {
    if (s.titulo) { if (y > doc.internal.pageSize.getHeight() - 40) { doc.addPage(); y = 20 } y = subtitulo(doc, y, s.titulo) }
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, theme: 'grid', styles: { fontSize: 8.5, cellPadding: 1.6 },
      headStyles: { fillColor: NEGRO, textColor: 255 },
      head: [s.columnas.map(txt)], body: s.filas.map((f) => f.map(txt)),
      foot: s.total ? [s.total.map(txt)] : undefined, footStyles: { fillColor: [235, 235, 235], textColor: 20, fontStyle: 'bold' },
      didParseCell: (d) => {
        d.cell.styles.halign = d.column.index < (s.izquierda ?? 1) ? 'left' : 'right'
        if (d.section === 'body' && s.negritas?.includes(d.row.index)) d.cell.styles.fontStyle = 'bold'
      },
    })
    y = finTabla(doc) + 8
  }
  if (nota) { doc.setFontSize(8); doc.setTextColor(110); doc.text(doc.splitTextToSize(txt(nota), doc.internal.pageSize.getWidth() - 2 * M), M, y) }
  pie(doc, `GasBol S.R.L. · ${titulo}`)
  doc.save(`${nombre}.pdf`)
}
