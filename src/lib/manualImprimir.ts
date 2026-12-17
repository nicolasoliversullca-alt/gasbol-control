/** Estilos de los manuales (pantalla e impresión) y su impresión / PDF */

export const CSS_MANUAL = `
.manual-doc{background:#fff;color:#111;border-radius:14px;padding:28px 32px;margin-top:14px;font-size:14px;line-height:1.5;box-shadow:0 2px 12px rgba(0,0,0,.08)}
.manual-doc h2{font-size:21px;margin:0 0 12px;padding-bottom:6px;border-bottom:3px solid #c8102e;color:#111}
.manual-doc h3{font-size:16px;margin:20px 0 8px;color:#111}
.manual-doc h4{font-size:13.5px;margin:12px 0 4px;color:#333;text-transform:none}
.manual-doc ul,.manual-doc ol{margin:4px 0 8px;padding-left:22px}
.manual-doc li{margin:2px 0}
.manual-doc p{margin:6px 0}
.manual-portada{text-align:center;padding:30px 0 34px;border-bottom:1px solid #ddd;margin-bottom:18px}
.manual-empresa{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#c8102e;font-weight:700}
.manual-titulo{font-size:28px;margin:10px 0 6px;color:#111;border:none}
.manual-sub{font-size:14px;color:#444}
.manual-meta{font-size:12px;color:#666;margin-top:14px}
.manual-seccion{margin-top:26px}
.manual-ficha{width:100%;border-collapse:collapse;margin:6px 0 10px;font-size:13px}
.manual-ficha th{width:170px;text-align:left;vertical-align:top;background:#f4f4f4;padding:6px 10px;border:1px solid #ddd;color:#333;font-weight:700;text-transform:none;letter-spacing:0}
.manual-ficha td{padding:6px 10px;border:1px solid #ddd}
.manual-tabla{width:100%;border-collapse:collapse;margin:8px 0;font-size:12.5px}
.manual-tabla th{background:#2b2b2b;color:#fff;padding:6px 8px;text-align:left;font-weight:700;text-transform:none;letter-spacing:0;border:1px solid #2b2b2b}
.manual-tabla td{border:1px solid #ddd;padding:5px 8px;vertical-align:top;background:#fff;color:#111}
.manual-tabla .centro{text-align:center}
.manual-tabla tr.resalta td{background:#fff4d6}
.manual-tabla .papel-hace{font-weight:700;color:#1e7d32}
.manual-tabla .papel-aprueba{font-weight:700;color:#c8102e}
.manual-tabla .papel-apoya{color:#555}
.manual-dos{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.manual-nota{font-size:12.5px;color:#555}
.manual-svg{width:100%;height:auto;display:block;margin:8px 0}
.manual-puesto,.manual-proc,.manual-tarea{break-inside:avoid-page}
.manual-proc{border-top:1px solid #e5e5e5;padding-top:4px;margin-top:10px}
.manual-pie{margin-top:24px;padding-top:8px;border-top:1px solid #ddd;font-size:11px;color:#777;text-align:center}
@media (max-width:640px){.manual-doc{padding:18px 14px}.manual-dos{grid-template-columns:1fr}.manual-ficha th{width:110px}}
`

const CSS_IMPRESION = `
@page{size:A4;margin:16mm 14mm}
body{margin:0;font-family:Arial,Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.manual-doc{box-shadow:none;border-radius:0;padding:0;margin:0}
.manual-portada{padding-top:60mm;border:none}
.manual-titulo{font-size:30px}
.manual-seccion{break-before:page;margin-top:0}
h2,h3,h4{break-after:avoid-page}
tr{break-inside:avoid}
.manual-pie{display:none}
`

/** Abre la ventana de impresión con el manual (ahí se elige la impresora o "Guardar como PDF") */
export function imprimirManual(html: string, titulo: string) {
  const marco = document.createElement('iframe')
  marco.setAttribute('aria-hidden', 'true')
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(marco)
  const doc = marco.contentDocument!
  const seguro = titulo.replace(/[<>&"]/g, '')
  doc.open()
  doc.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${seguro}</title><style>${CSS_MANUAL}${CSS_IMPRESION}</style></head><body>${html}</body></html>`)
  doc.close()
  setTimeout(() => { marco.contentWindow?.focus(); marco.contentWindow?.print(); setTimeout(() => marco.remove(), 2000) }, 150)
}
