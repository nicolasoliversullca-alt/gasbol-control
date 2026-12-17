import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from './supabase'
import { fecha } from './formato'
import type { Cierre } from '../types'
import type { ResumenCaja } from '../components/CuadroCaja'

import { CELESTE, DURAZNO, GRIS, M, NEGRO, ROJO, VERDE, aviso, bs, cargarLogo, encabezado, finTabla, firmas, hora, pie, subtitulo } from './pdfComun'

const FORMAS: Record<string, string> = { efectivo: 'Efectivo', qr: 'QR', deposito: 'Depósito' }
const TIPOS_PAGO: Record<string, string> = { adelanto: 'Pago a cuenta', saldo: 'Saldo', total: 'Pago total' }
const TIPOS_MOV: Record<string, string> = {
  pago_efectivo: 'Pago en efectivo', pago_qr: 'Pago por QR', deposito_banco: 'Depósito al banco',
  gasto_caja_chica: 'Gasto de caja chica', reposicion_caja_chica: 'Reposición de caja chica',
}
const ORIGEN: Record<string, string> = { efectivo: ' (del efectivo)', qr: ' (de la cuenta QR)', externo: ' (traído por un socio)' }

interface PagoFila { creado: string; monto: number; forma: string; tipo: string; anulado: boolean; usuario: string | null
  ordenes: { numero: number; cliente_nombre: string | null; vehiculos: { placa: string } | null; clientes: { nombre: string } | null } | null }
interface MovFila { creado: string; tipo: string; origen: string | null; monto: number; concepto: string; anulado: boolean; usuario: string | null
  gasto_conceptos: { nombre: string; gasto_grupos: { nombre: string } | null } | null }

/** Arma y descarga el PDF del cierre de caja de un día */
export async function descargarPdfCierre(cierre: Cierre, nombreSucursal: string) {
  const [res, pg, mv, us, logo] = await Promise.all([
    supabase.rpc('resumen_caja', { p_sucursal: cierre.sucursal_id, p_fecha: cierre.fecha }),
    supabase.from('pagos').select('creado, monto, forma, tipo, anulado, usuario, ordenes(numero, cliente_nombre, vehiculos(placa), clientes(nombre))')
      .eq('sucursal_id', cierre.sucursal_id).eq('fecha', cierre.fecha).order('creado'),
    supabase.from('caja_movimientos').select('creado, tipo, origen, monto, concepto, anulado, usuario, gasto_conceptos(nombre, gasto_grupos(nombre))')
      .eq('sucursal_id', cierre.sucursal_id).eq('fecha', cierre.fecha).order('creado'),
    supabase.from('profiles').select('id, nombre, rol'),
    cargarLogo(),
  ])
  if (res.error) throw res.error
  const r = res.data as ResumenCaja
  const pagos = ((pg.data ?? []) as unknown as PagoFila[]).filter((p) => !p.anulado)
  const movs = ((mv.data ?? []) as unknown as MovFila[]).filter((m) => !m.anulado)
  const perfiles = (us.data ?? []) as { id: string; nombre: string | null; rol: string }[]
  const nombre = (id: string | null) => perfiles.find((p) => p.id === id)?.nombre ?? ''

  const doc = new jsPDF({ unit: 'mm', format: 'letter' })
  const W = doc.internal.pageSize.getWidth()

  let y = encabezado(doc, logo, 'REPORTE DE CIERRE DE CAJA', [`Sucursal: ${nombreSucursal}`, `Fecha: ${fecha(cierre.fecha)}`])
  if (cierre.estado !== 'cerrado') {
    y = aviso(doc, y, cierre.estado === 'devuelto' ? 'CIERRE DEVUELTO POR EL SOCIO — NO VÁLIDO' : 'PENDIENTE DE LA FIRMA DEL SOCIO')
  }

  // ---------- 1. Saldos del día ----------
  y = subtitulo(doc, y, '1. Saldos del día')
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'grid',
    styles: { fontSize: 9.5, cellPadding: 2.2, lineColor: [210, 210, 210] },
    headStyles: { fillColor: NEGRO, textColor: 255, halign: 'center' },
    columnStyles: { 0: { cellWidth: 58 }, 1: { halign: 'right', fillColor: VERDE }, 2: { halign: 'right', fillColor: CELESTE }, 3: { halign: 'right', fillColor: DURAZNO } },
    head: [['', 'Efectivo', `QR${r.cuenta_qr ? ` (${r.cuenta_qr})` : ''}`, 'Caja chica']],
    body: [
      ['Saldo inicial', bs(r.saldo_inicial), bs(r.qr_saldo_inicial), bs(r.cc_saldo_inicial)],
      ['(+) Cobrado hoy / reposición', bs(r.efectivo), bs(r.qr_entradas), bs(r.cc_reposiciones)],
      ['(-) Pagos / gastos de hoy', bs(r.salidas_efectivo), bs(r.qr_salidas), bs(r.cc_gastos)],
      [{ content: 'Saldo final', styles: { fontStyle: 'bold' } },
        { content: bs(r.esperado), styles: { fontStyle: 'bold' } },
        { content: bs(r.qr_esperado), styles: { fontStyle: 'bold' } },
        { content: bs(r.cc_saldo_final), styles: { fontStyle: 'bold' } }],
    ],
  })
  y = finTabla(doc) + 2
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GRIS)
  const nota = doc.splitTextToSize(
    `Pagos en efectivo: pagos ${bs(r.pagos_efectivo)}, depósitos al banco ${bs(r.depositos_banco)}, reposición de caja chica ${bs(r.repos_efectivo)}.  ` +
    `Pagos en QR: pagos ${bs(r.qr_pagos)}, reposición de caja chica ${bs(r.qr_repos)}, transferencias ${bs(r.qr_otras_salidas)}.`, W - 2 * M)
  doc.text(nota, M, y + 2.5)
  y += 3 + nota.length * 3.5 + 5

  // ---------- 2. Arqueo ----------
  y = subtitulo(doc, y, '2. Arqueo')
  const dif = (n: number | null) => n === null ? '—' : bs(n)
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'grid',
    styles: { fontSize: 9.5, cellPadding: 2.2, lineColor: [210, 210, 210] },
    headStyles: { fillColor: [240, 240, 240], textColor: NEGRO },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
    head: [['', 'Según la app', 'Contado / según el banco', 'Diferencia']],
    body: [
      ['Efectivo', bs(cierre.esperado), bs(cierre.contado), dif(cierre.diferencia)],
      ['Cuenta QR', bs(cierre.qr_esperado), cierre.qr_banco === null ? 'No se registró' : bs(cierre.qr_banco), dif(cierre.qr_diferencia)],
    ],
    didParseCell: (d) => {
      if (d.section === 'body' && d.column.index === 3 && d.cell.raw !== '—' && Number(String(d.cell.raw).replace(/[^\d,-]/g, '').replace(',', '.')) !== 0) {
        d.cell.styles.textColor = ROJO; d.cell.styles.fontStyle = 'bold'
      }
    },
  })
  y = finTabla(doc) + 5
  if (cierre.explicacion || cierre.comentario_socio) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...NEGRO)
    for (const t of [cierre.explicacion && `Explicación de la diferencia: ${cierre.explicacion}`, cierre.comentario_socio && `Comentario del socio: ${cierre.comentario_socio}`]) {
      if (!t) continue
      const l = doc.splitTextToSize(t, W - 2 * M); doc.text(l, M, y); y += l.length * 4.2 + 1
    }
  }

  // ---------- 3. Cobros del día ----------
  y += 2
  y = subtitulo(doc, y, `3. Cobros del día (${pagos.length})`)
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'striped',
    styles: { fontSize: 8.5, cellPadding: 1.8 },
    headStyles: { fillColor: ROJO, textColor: 255 },
    columnStyles: { 5: { halign: 'right' } },
    head: [['Hora', 'Orden', 'Placa / cliente', 'Forma', 'Tipo', 'Monto', 'Cobró']],
    body: pagos.length ? pagos.map((p) => [
      hora(p.creado), `N° ${p.ordenes?.numero ?? ''}`,
      `${p.ordenes?.vehiculos?.placa ?? 'Venta'} · ${p.ordenes?.clientes?.nombre ?? p.ordenes?.cliente_nombre ?? ''}`,
      FORMAS[p.forma] ?? p.forma, TIPOS_PAGO[p.tipo] ?? p.tipo, bs(p.monto), nombre(p.usuario),
    ]) : [[{ content: 'Sin cobros este día', colSpan: 7, styles: { halign: 'center', textColor: GRIS } }]],
    foot: pagos.length ? [[{ content: 'Total cobrado', colSpan: 5 }, { content: bs(pagos.reduce((a, p) => a + Number(p.monto), 0)), styles: { halign: 'right' } }, '']] : undefined,
    footStyles: { fillColor: [240, 240, 240], textColor: NEGRO, fontStyle: 'bold' },
  })
  y = finTabla(doc) + 7

  // ---------- 4. Pagos, depósitos y caja chica ----------
  y = subtitulo(doc, y, `4. Pagos, depósitos y caja chica (${movs.length})`)
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'striped',
    styles: { fontSize: 8.5, cellPadding: 1.8 },
    headStyles: { fillColor: NEGRO, textColor: 255 },
    columnStyles: { 3: { halign: 'right' } },
    head: [['Hora', 'Tipo', 'Concepto', 'Monto', 'Registró']],
    body: movs.length ? movs.map((m) => [
      hora(m.creado), (TIPOS_MOV[m.tipo] ?? m.tipo) + (m.origen ? ORIGEN[m.origen] ?? '' : ''),
      (m.gasto_conceptos ? `${m.gasto_conceptos.gasto_grupos?.nombre ?? ''} · ${m.gasto_conceptos.nombre}` + (m.concepto !== m.gasto_conceptos.nombre ? ` (${m.concepto})` : '') : m.concepto),
      bs(m.monto), nombre(m.usuario),
    ]) : [[{ content: 'Sin movimientos este día', colSpan: 5, styles: { halign: 'center', textColor: GRIS } }]],
  })
  y = finTabla(doc) + 6

  // ---------- Firmas y pie ----------
  const rolDe = (id: string | null) => {
    const r = perfiles.find((p) => p.id === id)?.rol
    return r === 'socio' ? 'Socio' : r === 'secretaria' ? 'Secretaria' : r ? r[0].toUpperCase() + r.slice(1) : 'Secretaria'
  }
  const pendiente = cierre.estado === 'pendiente_socio'
  firmas(doc, y, [
    { titulo: 'Elaborado por', nombre: nombre(cierre.secretaria_id), rol: rolDe(cierre.secretaria_id), cuando: cierre.firma_secretaria },
    { titulo: cierre.estado === 'devuelto' ? 'Devuelto por' : 'Aprobado por', nombre: pendiente ? '' : nombre(cierre.socio_id), rol: 'Socio',
      cuando: pendiente ? null : cierre.firma_socio, nota: pendiente ? 'Pendiente de firma' : undefined },
  ])
  pie(doc, `GasBol S.R.L. · Cierre de caja ${nombreSucursal} ${fecha(cierre.fecha)}`)

  doc.save(`Cierre_de_caja_${nombreSucursal.replace(/\s+/g, '_')}_${cierre.fecha}.pdf`)
}
