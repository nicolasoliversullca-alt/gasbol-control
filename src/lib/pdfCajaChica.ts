import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from './supabase'
import { DURAZNO, GRIS, M, NEGRO, aviso, bs, cargarLogo, encabezado, fechaCorta, fechaHora, finTabla, firmas, imagenComoDataUrl, pie, subtitulo } from './pdfComun'

interface MovCC {
  id: string; creado: string; tipo: 'gasto_caja_chica' | 'reposicion_caja_chica'; origen: string | null
  monto: number; concepto: string; comprobante: string | null; usuario: string | null; anulado: boolean
  gasto_conceptos: { nombre: string; gasto_grupos: { nombre: string } | null } | null
}

const ORIGEN: Record<string, string> = { efectivo: 'del efectivo de la caja', qr: 'de la cuenta QR', externo: 'traído por un socio' }

/**
 * Rendición de caja chica en PDF.
 * - Sin `reposicionId`: gastos desde la última reposición hasta hoy (para pedir la reposición).
 * - Con `reposicionId`: gastos entre la reposición anterior y esa reposición (rendición ya repuesta).
 */
export async function descargarPdfCajaChica(sucursalId: string, nombreSucursal: string, tope: number, reposicionId?: string) {
  const [mv, us, logo] = await Promise.all([
    supabase.from('caja_movimientos').select('id, creado, tipo, origen, monto, concepto, comprobante, usuario, anulado, gasto_conceptos(nombre, gasto_grupos(nombre))')
      .eq('sucursal_id', sucursalId).in('tipo', ['gasto_caja_chica', 'reposicion_caja_chica']).order('creado'),
    supabase.from('profiles').select('id, nombre, rol'),
    cargarLogo(),
  ])
  if (mv.error) throw mv.error
  const todos = ((mv.data ?? []) as unknown as MovCC[]).filter((m) => !m.anulado)
  const clasif = (g: MovCC) => g.gasto_conceptos ? `${g.gasto_conceptos.gasto_grupos?.nombre ?? ''} · ${g.gasto_conceptos.nombre}` : ''
  const perfiles = (us.data ?? []) as { id: string; nombre: string | null; rol: string }[]
  const nombre = (id: string | null) => perfiles.find((p) => p.id === id)?.nombre ?? ''
  const rol = (id: string | null) => perfiles.find((p) => p.id === id)?.rol

  // Período: desde la reposición anterior hasta la reposición elegida (o hasta hoy)
  const repos = todos.filter((m) => m.tipo === 'reposicion_caja_chica')
  const repo = reposicionId ? repos.find((r) => r.id === reposicionId) ?? null : null
  if (reposicionId && !repo) throw new Error('No se encontró la reposición')
  const hasta = repo ? repo.creado : null
  const previas = repos.filter((r) => !hasta || r.creado < hasta)
  const anterior = previas.length ? previas[previas.length - 1] : null
  const desde = anterior?.creado ?? null
  const gastos = todos.filter((m) => m.tipo === 'gasto_caja_chica' && (!desde || m.creado > desde) && (!hasta || m.creado < hasta))

  // Saldo justo después de la reposición anterior (fondo con que empezó el período)
  const saldoHasta = (t: string | null) => todos
    .filter((m) => t !== null && m.creado <= t)
    .reduce((a, m) => a + (m.tipo === 'reposicion_caja_chica' ? Number(m.monto) : -Number(m.monto)), 0)
  const saldoInicial = saldoHasta(desde)
  const totalGastado = gastos.reduce((a, g) => a + Number(g.monto), 0)
  const saldoAntes = saldoInicial - totalGastado
  const aReponer = repo ? Number(repo.monto) : Math.max(Number(tope) - saldoAntes, 0)

  const doc = new jsPDF({ unit: 'mm', format: 'letter' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const periodo = `Período: ${desde ? fechaCorta(desde) : 'inicio'} al ${fechaCorta(hasta ?? new Date().toISOString())}`
  let y = encabezado(doc, logo, 'RENDICIÓN DE CAJA CHICA', [`Sucursal: ${nombreSucursal}`, `Fecha: ${fechaCorta(new Date().toISOString())}`, periodo])
  if (!repo) y = aviso(doc, y, 'GASTOS PENDIENTES DE REPOSICIÓN') + 3

  // ---------- 1. Resumen ----------
  y = subtitulo(doc, y, '1. Resumen')
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'grid',
    styles: { fontSize: 10, cellPadding: 2.4, lineColor: [215, 215, 215] },
    columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right', fillColor: DURAZNO } },
    body: [
      ['Fondo (tope) de caja chica', bs(tope)],
      [`Saldo al inicio del período${anterior ? ` (reposición del ${fechaCorta(anterior.creado)})` : ''}`, bs(saldoInicial)],
      [`(-) Total gastado en el período (${gastos.length} gastos)`, bs(totalGastado)],
      ['Saldo antes de reponer', bs(saldoAntes)],
      [{ content: repo ? `Monto repuesto (${ORIGEN[repo.origen ?? ''] ?? ''}, ${fechaHora(repo.creado)})` : 'Monto a reponer (hasta completar el tope)', styles: { fontStyle: 'bold' } },
        { content: bs(aReponer), styles: { fontStyle: 'bold' } }],
    ],
  })
  y = finTabla(doc) + 8

  // ---------- 2. Detalle de gastos ----------
  y = subtitulo(doc, y, `2. Detalle de gastos (${gastos.length})`)
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'striped',
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: NEGRO, textColor: 255 },
    columnStyles: { 0: { cellWidth: 9, halign: 'center' }, 1: { cellWidth: 26 }, 4: { cellWidth: 26 }, 5: { halign: 'center', cellWidth: 20 }, 6: { halign: 'right', cellWidth: 24 } },
    head: [['N°', 'Fecha', 'Grupo · concepto', 'Detalle', 'Registró', 'Comprob.', 'Monto']],
    body: gastos.length ? gastos.map((g, i) => [String(i + 1), fechaHora(g.creado), clasif(g), g.concepto, nombre(g.usuario), g.comprobante ? `Anexo ${i + 1}` : '—', bs(g.monto)])
      : [[{ content: 'No hay gastos en este período', colSpan: 7, styles: { halign: 'center', textColor: GRIS } }]],
    foot: gastos.length ? [[{ content: 'TOTAL GASTADO', colSpan: 6, styles: { halign: 'right' } }, { content: bs(totalGastado), styles: { halign: 'right' } }]] : undefined,
    footStyles: { fillColor: DURAZNO, textColor: NEGRO, fontStyle: 'bold' },
  })
  y = finTabla(doc) + 6

  // ---------- 3. Total por grupo de gasto ----------
  if (gastos.length) {
    const porGrupo = new Map<string, number>()
    gastos.forEach((g) => { const k = g.gasto_conceptos?.gasto_grupos?.nombre ?? 'Sin clasificar'; porGrupo.set(k, (porGrupo.get(k) ?? 0) + Number(g.monto)) })
    y = subtitulo(doc, y + 2, '3. Total por grupo de gasto')
    autoTable(doc, {
      startY: y, margin: { left: M, right: M + 70 }, theme: 'grid', styles: { fontSize: 9, cellPadding: 1.8 },
      columnStyles: { 1: { halign: 'right', cellWidth: 30 } },
      body: [...porGrupo.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, bs(v)]),
    })
    y = finTabla(doc) + 6
  }

  // ---------- Firmas ----------
  const quienes = new Map<string, number>()
  gastos.forEach((g) => g.usuario && quienes.set(g.usuario, (quienes.get(g.usuario) ?? 0) + 1))
  const rinde = [...quienes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const aprueba = repo && rol(repo.usuario) === 'socio' ? repo.usuario : null
  firmas(doc, y, [
    { titulo: 'Rendido por', nombre: nombre(rinde), rol: rol(rinde) === 'socio' ? 'Socio' : 'Secretaria' },
    { titulo: 'Revisado y aprobado por', nombre: nombre(aprueba), rol: 'Socio' },
  ])

  // ---------- Anexo: fotos de los comprobantes ----------
  const conFoto = gastos.map((g, i) => ({ g, n: i + 1 })).filter((x) => x.g.comprobante)
  if (conFoto.length) {
    const firmadas = await supabase.storage.from('comprobantes').createSignedUrls(conFoto.map((x) => x.g.comprobante!), 600)
    const urls = new Map((firmadas.data ?? []).map((f) => [f.path, f.signedUrl]))
    doc.addPage()
    let ya = subtitulo(doc, 20, 'Anexo: comprobantes de los gastos') + 4
    const celdaW = (W - 2 * M - 10) / 2, celdaH = 105
    let col = 0
    for (const { g, n } of conFoto) {
      if (ya + celdaH > H - 15) { doc.addPage(); ya = 20; col = 0 }
      const x = M + col * (celdaW + 10)
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...NEGRO)
      doc.text(`Anexo ${n} · ${bs(g.monto)}`, x, ya)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GRIS)
      doc.text(doc.splitTextToSize(`${fechaHora(g.creado)} · ${g.concepto}`, celdaW)[0], x, ya + 4)
      const url = urls.get(g.comprobante!)
      const img = url ? await imagenComoDataUrl(url) : null
      doc.setDrawColor(220, 220, 220); doc.rect(x, ya + 6, celdaW, celdaH - 12)
      if (img) {
        const esc = Math.min((celdaW - 4) / img.w, (celdaH - 16) / img.h)
        const w = img.w * esc, h = img.h * esc
        doc.addImage(img.data, img.tipo, x + (celdaW - w) / 2, ya + 8 + (celdaH - 16 - h) / 2, w, h, undefined, 'MEDIUM')
      } else {
        doc.text('Comprobante en PDF u otro formato: ver en la app', x + celdaW / 2, ya + celdaH / 2, { align: 'center' })
      }
      col++
      if (col === 2) { col = 0; ya += celdaH + 4 }
    }
  }

  pie(doc, `GasBol S.R.L. · Rendición de caja chica ${nombreSucursal}`)
  const sufijo = repo ? fechaCorta(repo.creado).split('/').reverse().join('-') : 'pendiente'
  doc.save(`Rendicion_caja_chica_${nombreSucursal.replace(/\s+/g, '_')}_${sufijo}.pdf`)
}
