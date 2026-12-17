import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { M, NEGRO, bs, cargarLogo, encabezado, finTabla, firmas, pie } from './pdfComun'
import { nombreMes } from './excel'

export interface FilaPlanilla { nombre: string; puesto: string; sucursal: string; sueldo: number; adelantos: number; bonos: number; descuentos: number; a_pagar: number }

/** Planilla de sueldos del mes, con columna para la firma de cada persona */
export async function descargarPdfPlanilla(mes: string, filas: FilaPlanilla[], quien: string) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' })
  const logo = await cargarLogo()
  let y = encabezado(doc, logo, 'Planilla de sueldos', [nombreMes(mes), `${filas.length} persona(s)`])
  const t = filas.reduce((a, f) => ({ s: a.s + Number(f.sueldo), ad: a.ad + Number(f.adelantos), b: a.b + Number(f.bonos), d: a.d + Number(f.descuentos), p: a.p + Number(f.a_pagar) }), { s: 0, ad: 0, b: 0, d: 0, p: 0 })
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2.2, minCellHeight: 11, valign: 'middle' },
    headStyles: { fillColor: NEGRO, textColor: 255 },
    columnStyles: { 0: { cellWidth: 8, halign: 'center' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right', fontStyle: 'bold' }, 9: { cellWidth: 50 } },
    head: [['N°', 'Nombre', 'Puesto', 'Sucursal', 'Sueldo', 'Adelantos', 'Bonos', 'Descuentos', 'Líquido a pagar', 'Recibí conforme (firma)']],
    body: filas.map((f, i) => [String(i + 1), f.nombre, f.puesto, f.sucursal, bs(f.sueldo), bs(f.adelantos), bs(f.bonos), bs(f.descuentos), bs(f.a_pagar), '']),
    foot: [[{ content: 'TOTAL', colSpan: 4, styles: { halign: 'right' } }, bs(t.s), bs(t.ad), bs(t.b), bs(t.d), bs(t.p), '']],
    footStyles: { fillColor: [240, 240, 240], textColor: NEGRO, fontStyle: 'bold', halign: 'right' },
  })
  y = finTabla(doc) + 8
  firmas(doc, y, [{ titulo: 'Elaborado por', nombre: quien, rol: 'Socio' }, { titulo: 'Aprobado por', nombre: '', rol: 'Socio' }])
  pie(doc, `GasBol S.R.L. · Planilla de sueldos ${nombreMes(mes)}`)
  doc.save(`Planilla_sueldos_${mes}.pdf`)
}
