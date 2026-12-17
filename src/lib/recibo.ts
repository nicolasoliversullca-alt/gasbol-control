/** Recibo de pago de una orden: el mismo HTML se usa para la vista previa y para imprimir */

export interface DatosRecibo {
  numero: string              // ej. "41-2"
  fecha: Date
  empresa: { nombre: string; razon_social: string | null; nit: string | null; direccion: string | null; telefono: string | null; lema: string | null }
  logo: string | null
  sucursal: string
  orden: number
  esVenta: boolean
  cliente: string
  whatsapp: string | null
  placa: string | null
  conceptos: { detalle: string; importe: number; tipo: 'servicio' | 'producto' }[]
  total: number               // total de la orden
  programa: number            // lo que paga el programa (0 si no es del programa)
  pagadoAntes: number
  devoluciones?: number      // devoluciones que rebajaron lo que debe el cliente
  monto: number               // este pago
  forma: string               // Efectivo, QR, Depósito
  formas?: { forma: string; monto: number }[]   // pago combinado (2 o más formas)
  recibio: string
  anulado?: boolean
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const bs = (n: number) => 'Bs ' + Number(n || 0).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const UNI = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince',
  'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco',
  'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve']
const DEC = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa']
const CEN = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos']

function menosDeMil(n: number): string {
  if (n === 0) return ''
  if (n === 100) return 'cien'
  const c = Math.floor(n / 100), r = n % 100
  let t = CEN[c]
  if (r) {
    const d = r < 30 ? UNI[r] : DEC[Math.floor(r / 10)] + (r % 10 ? ' y ' + UNI[r % 10] : '')
    t = (t ? t + ' ' : '') + d
  }
  return t
}

/** 230.5 → "Doscientos treinta 50/100 Bolivianos" */
export function montoEnLetras(monto: number): string {
  const entero = Math.floor(Math.round(monto * 100) / 100)
  const cent = Math.round((monto - entero) * 100)
  let t: string
  if (entero === 0) t = 'cero'
  else {
    const mill = Math.floor(entero / 1_000_000), miles = Math.floor((entero % 1_000_000) / 1000), resto = entero % 1000
    const partes: string[] = []
    if (mill) partes.push(mill === 1 ? 'un millón' : menosDeMil(mill).replace(/uno$/, 'un') + ' millones')
    if (miles) partes.push(miles === 1 ? 'mil' : menosDeMil(miles).replace(/uno$/, 'un').replace(/veintiuno$/, 'veintiún') + ' mil')
    if (resto) partes.push(menosDeMil(resto))
    t = partes.join(' ')
  }
  t = t.charAt(0).toUpperCase() + t.slice(1)
  return `${t} ${String(cent).padStart(2, '0')}/100 Bolivianos`
}

export const CSS_RECIBO = `
.recibo{font-family:Arial,Helvetica,sans-serif;color:#111;background:#fff;width:100%;max-width:440px;margin:0 auto;padding:16px 18px;border:1px solid #ddd;border-radius:6px;font-size:12px;line-height:1.35;position:relative}
.recibo .rc-cab{display:flex;gap:10px;align-items:center;border-bottom:2px solid #c8102e;padding-bottom:8px;margin-bottom:8px}
.recibo .rc-cab img{max-height:46px;max-width:120px;object-fit:contain}
.recibo .rc-emp{flex:1;min-width:0}
.recibo .rc-emp b{font-size:14px;display:block}
.recibo .rc-emp small{display:block;color:#555;font-size:10.5px}
.recibo .rc-tit{display:flex;justify-content:space-between;align-items:baseline;margin:6px 0}
.recibo .rc-tit h3{margin:0;font-size:15px;letter-spacing:.04em}
.recibo .rc-tit span{font-weight:700;color:#c8102e}
.recibo table{width:100%;border-collapse:collapse;margin:4px 0}
.recibo td{padding:3px 0;vertical-align:top}
.recibo td.n{text-align:right;white-space:nowrap;padding-left:8px}
.recibo .rc-datos td:first-child{color:#555;width:38%}
.recibo .rc-forma td{font-size:12px;padding-left:12px}
.recibo .rc-det{font-size:10.5px;color:#666;margin-top:1px}
.recibo .rc-lin{border-top:1px dashed #bbb;margin:6px 0}
.recibo .rc-pago{background:#f3f3f3;border-radius:4px;padding:6px 8px;margin:6px 0}
.recibo .rc-pago td{font-size:13px}
.recibo .rc-pago .grande td{font-size:16px;font-weight:700}
.recibo .rc-letras{font-style:italic;margin:4px 0 2px}
.recibo .rc-saldo td{font-weight:700}
.recibo .rc-firmas{display:flex;gap:24px;margin-top:34px}
.recibo .rc-firmas div{flex:1;border-top:1px solid #333;text-align:center;padding-top:3px;font-size:10.5px}
.recibo .rc-pie{text-align:center;color:#666;font-size:10px;margin-top:10px}
.recibo .rc-anulado{position:absolute;top:40%;left:0;right:0;text-align:center;font-size:40px;font-weight:800;color:rgba(200,16,46,.25);transform:rotate(-18deg);pointer-events:none}
`

/** En el recibo los ítems van agrupados: Servicios realizados y Productos vendidos */
function grupos(d: DatosRecibo): string {
  return ([['servicio', 'Servicios realizados'], ['producto', 'Productos vendidos']] as const).map(([t, titulo]) => {
    const l = d.conceptos.filter((c) => c.tipo === t)
    if (!l.length) return ''
    const total = l.reduce((a, c) => a + Number(c.importe || 0), 0)
    return `<tr><td>${titulo}<div class="rc-det">${l.map((c) => esc(c.detalle)).join(' · ')}</div></td><td class="n">${bs(total)}</td></tr>`
  }).join('')
}

export function htmlRecibo(d: DatosRecibo): string {
  const e = d.empresa
  const aCargo = Math.max(d.total - d.programa, 0)
  const dev = Number(d.devoluciones || 0)
  const saldo = Math.max(aCargo - dev - d.pagadoAntes - d.monto, 0)
  const tipo = saldo <= 0.004 ? (d.pagadoAntes > 0 ? 'Pago del saldo' : 'Pago total') : 'Pago a cuenta'
  const fecha = d.fecha.toLocaleString('es-BO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const datosEmp = [e.razon_social && e.razon_social !== e.nombre ? e.razon_social : null, e.nit && `NIT ${e.nit}`, e.direccion, e.telefono && `Tel. ${e.telefono}`].filter(Boolean)
  return `<div class="recibo">
${d.anulado ? '<div class="rc-anulado">ANULADO</div>' : ''}
<div class="rc-cab">${d.logo ? `<img src="${esc(d.logo)}" alt="">` : ''}<div class="rc-emp"><b>${esc(e.nombre)}</b>${datosEmp.map((x) => `<small>${esc(x)}</small>`).join('')}<small>Sucursal ${esc(d.sucursal)}</small></div></div>
<div class="rc-tit"><h3>RECIBO DE PAGO</h3><span>N° ${esc(d.numero)}</span></div>
<table class="rc-datos"><tbody>
<tr><td>Fecha</td><td>${esc(fecha)}</td></tr>
<tr><td>${d.esVenta ? 'Venta' : 'Orden de trabajo'}</td><td>N° ${d.orden}</td></tr>
<tr><td>Cliente</td><td><b>${esc(d.cliente)}</b>${d.whatsapp ? ` · ${esc(d.whatsapp)}` : ''}</td></tr>
${d.placa ? `<tr><td>Vehículo</td><td><b>${esc(d.placa)}</b></td></tr>` : ''}
</tbody></table>
<div class="rc-lin"></div>
<table><tbody>
${grupos(d)}
<tr><td><b>Total</b></td><td class="n"><b>${bs(d.total)}</b></td></tr>
${d.programa > 0 ? `<tr><td>Paga el programa del gobierno</td><td class="n">− ${bs(d.programa)}</td></tr><tr><td>A cargo del cliente</td><td class="n">${bs(aCargo)}</td></tr>` : ''}
${dev > 0 ? `<tr><td>Devoluciones</td><td class="n">− ${bs(dev)}</td></tr>` : ''}
${d.pagadoAntes > 0 ? `<tr><td>Pagado antes</td><td class="n">− ${bs(d.pagadoAntes)}</td></tr>` : ''}
</tbody></table>
<div class="rc-pago"><table><tbody>
<tr class="grande"><td>Recibimos</td><td class="n">${bs(d.monto)}</td></tr>
${d.formas && d.formas.length > 1
    ? `<tr><td colspan="2">Formas de pago</td></tr>${d.formas.map((f) => `<tr class="rc-forma"><td>${esc(f.forma)}</td><td class="n">${bs(f.monto)}</td></tr>`).join('')}`
    : `<tr><td>Forma de pago</td><td class="n">${esc(d.forma)}</td></tr>`}
<tr><td>Concepto</td><td class="n">${tipo}</td></tr>
</tbody></table>
<div class="rc-letras">Son: ${esc(montoEnLetras(d.monto))}</div></div>
<table class="rc-saldo"><tbody><tr><td>Saldo pendiente</td><td class="n">${bs(saldo)}</td></tr></tbody></table>
<div class="rc-firmas"><div>Recibí conforme<br>${esc(d.recibio)}</div><div>Entregué conforme<br>${esc(d.cliente)}</div></div>
<div class="rc-pie">${e.lema ? esc(e.lema) + ' · ' : ''}Gracias por su preferencia. Este recibo no es factura.</div>
</div>`
}

/** Imprime el recibo en una ventana aparte del navegador (sin salir de la app) */
export function imprimirRecibo(d: DatosRecibo) {
  const marco = document.createElement('iframe')
  marco.setAttribute('aria-hidden', 'true')
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(marco)
  const doc = marco.contentDocument!
  doc.open()
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Recibo ${esc(d.numero)}</title><style>${CSS_RECIBO}
@page{size:auto;margin:10mm}body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.recibo{border:none;max-width:100mm;padding:0}</style></head><body>${htmlRecibo(d)}</body></html>`)
  doc.close()
  let listo = false
  const imprimir = () => { if (listo) return; listo = true; marco.contentWindow?.focus(); marco.contentWindow?.print(); setTimeout(() => marco.remove(), 1500) }
  const img = doc.querySelector('img')
  if (img && !img.complete) { img.onload = imprimir; img.onerror = imprimir; setTimeout(imprimir, 2500) } else setTimeout(imprimir, 100)
}
