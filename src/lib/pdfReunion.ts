import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { GRIS, M, NEGRO, ROJO, bs, cargarLogo, encabezado, finTabla, firmas, pie, subtitulo } from './pdfComun'
import { nombreMes } from './excel'
import type { ResumenReunion } from '../types'

/** Resumen para la reunión mensual de socios */
export async function descargarPdfReunion(mes: string, r: ResumenReunion) {
  const doc = new jsPDF({ unit: 'mm', format: 'letter' })
  const logo = await cargarLogo()
  let y = encabezado(doc, logo, 'Resumen para la reunión de socios', [nombreMes(mes), `Datos hasta el ${r.hasta.split('-').reverse().join('/')}`])
  const tabla = (head: string[], body: string[][], startY: number, opts: object = {}) => {
    autoTable(doc, { startY, margin: { left: M, right: M }, theme: 'grid', styles: { fontSize: 9, cellPadding: 1.8 }, headStyles: { fillColor: NEGRO, textColor: 255 },
      columnStyles: Object.fromEntries(head.map((_, i) => [i, i === 0 ? {} : { halign: 'right' }])), head: [head], body, ...opts })
    return finTabla(doc) + 7
  }
  const S = r.sucursales
  y = subtitulo(doc, y, '1. Resultado del mes por sucursal')
  y = tabla(['Indicador', ...S.map((s) => s.sucursal), 'Total'], [
    ['Vendido (órdenes terminadas)', ...S.map((s) => bs(s.ventas)), bs(S.reduce((a, s) => a + Number(s.ventas), 0))],
    ['Meta de ventas', ...S.map((s) => s.meta_ventas ? bs(s.meta_ventas) : '—'), bs(S.reduce((a, s) => a + Number(s.meta_ventas), 0))],
    ['Avance de la meta', ...S.map((s) => s.meta_ventas ? Math.round(Number(s.ventas) / Number(s.meta_ventas) * 100) + '%' : '—'), ''],
    ['Ganancia de las órdenes', ...S.map((s) => bs(s.ganancia)), bs(S.reduce((a, s) => a + Number(s.ganancia), 0))],
    ['Gastos fijos del mes', ...S.map((s) => bs(s.gasto_fijo)), bs(S.reduce((a, s) => a + Number(s.gasto_fijo), 0))],
    ['RESULTADO (ganancia - gastos fijos)', ...S.map((s) => bs(s.resultado)), bs(S.reduce((a, s) => a + Number(s.resultado), 0))],
    ['Mantenimientos (meta)', ...S.map((s) => `${s.mantenimientos}${s.meta_mant ? ` (${s.meta_mant})` : ''}`), String(S.reduce((a, s) => a + Number(s.mantenimientos), 0))],
    ['Días que cubrieron los gastos', ...S.map((s) => `${s.dias_cubiertos} de ${s.dias_trabajados}`), ''],
    ['Diferencias de caja', ...S.map((s) => `${bs(s.dif_caja)} (${s.cierres_con_dif} cierre/s)`), ''],
    ['Faltante último conteo', ...S.map((s) => s.faltante_inventario === null ? 'sin conteo' : bs(s.faltante_inventario)), ''],
    ['Clientes avisados / volvieron', ...S.map((s) => `${s.avisos.vehiculos} / ${s.avisos.volvieron}`), ''],
  ], y, { didParseCell: (d: { row: { index: number }; cell: { styles: { fontStyle: string; textColor: number[] } }; section: string; column: { index: number }; cell2?: unknown }) => { if (d.section === 'body' && d.row.index === 5) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.textColor = ROJO } } })

  y = subtitulo(doc, y, '2. Ganancia por servicio')
  y = tabla(['Servicio', 'Cantidad', 'Ingresos', 'Productos', 'Mano de obra', 'Ganancia'], r.servicios.map((x) => [x.servicio, String(x.cantidad), bs(x.ingresos), bs(x.repuestos), bs(x.mano_obra), bs(x.ganancia)]), y)

  if (y > 220) { doc.addPage(); y = 20 }
  y = subtitulo(doc, y, '3. Dinero: programa del gobierno y flujo de las próximas 4 semanas')
  let saldo = Number(r.flujo.saldo_inicial)
  const filasF = r.flujo.semanas.map((w) => {
    const ini = saldo; saldo += Number(w.programa) + Number(r.flujo.clientes_semana) - Number(w.gastos_fijos) - Number(w.compras)
    return [`Semana ${w.n} (${w.desde.slice(8)}/${w.desde.slice(5, 7)})`, bs(ini), bs(w.programa), bs(r.flujo.clientes_semana), bs(Number(w.gastos_fijos) + Number(w.compras)), bs(saldo)]
  })
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRIS)
  doc.text(`Por cobrar al programa: ${bs(r.programa.por_cobrar)} · ${r.programa.ordenes} orden(es) · ${r.programa.dias_promedio} días promedio · ${r.programa.mas_30} con más de 30 días`, M, y + 3)
  y = tabla(['Semana', 'Saldo inicial', '+ Programa', '+ Clientes (est.)', '- Gastos y compras', 'Saldo final'], filasF, y + 6)

  if (y > 220) { doc.addPage(); y = 20 }
  y = subtitulo(doc, y, '4. Gastos del mes por grupo')
  y = tabla(['Grupo', 'Monto'], [...r.gastos.map((g) => [g.grupo, bs(g.monto)]), ['TOTAL', bs(r.gastos.reduce((a, g) => a + Number(g.monto), 0))]], y)

  if (y > 200) { doc.addPage(); y = 20 }
  y = subtitulo(doc, y, '5. Decisiones y responsables')
  doc.setDrawColor(200, 200, 200)
  for (let i = 0; i < 6; i++) doc.line(M, y + 8 + i * 8, doc.internal.pageSize.getWidth() - M, y + 8 + i * 8)
  firmas(doc, y + 56, [{ titulo: 'Socio', nombre: 'Miguel', rol: 'Socio administrador' }, { titulo: 'Socio', nombre: 'Delfo', rol: 'Socio administrador' }])
  pie(doc, `GasBol S.R.L. · Reunión de socios ${nombreMes(mes)}`)
  doc.save(`Reunion_socios_${mes}.pdf`)
}
