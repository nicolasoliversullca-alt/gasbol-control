
/** Descarga un Excel con una o varias hojas. Cada hoja es una lista de filas (objetos: título de columna → valor). */
export async function descargarExcel(nombre: string, hojas: { nombre: string; filas: Record<string, unknown>[] }[]) {
  const XLSX = await import('xlsx') // la librería se descarga solo cuando se usa
  const wb = XLSX.utils.book_new()
  hojas.forEach((h) => {
    const ws = XLSX.utils.json_to_sheet(h.filas.length ? h.filas : [{ 'Sin datos': '' }])
    const cols = Object.keys(h.filas[0] ?? { 'Sin datos': '' })
    ws['!cols'] = cols.map((c) => ({ wch: Math.min(45, Math.max(c.length + 2, ...h.filas.map((f) => String(f[c] ?? '').length + 1))) }))
    XLSX.utils.book_append_sheet(wb, ws, h.nombre.slice(0, 31))
  })
  XLSX.writeFile(wb, nombre.endsWith('.xlsx') ? nombre : nombre + '.xlsx')
}

export const nombreMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  return ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][m - 1] + ' ' + a
}
