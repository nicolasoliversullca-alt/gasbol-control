export function bs(n: number | null | undefined): string {
  const v = Number(n ?? 0)
  return 'Bs ' + v.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** '2025-03-15' → '15/03/2025' */
export function fecha(f: string | null | undefined): string {
  if (!f) return '—'
  const [a, m, d] = f.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

export function fechaHora(f: string | null | undefined): string {
  if (!f) return '—'
  return new Date(f).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' })
}

export function hoyISO(): string {
  const d = new Date()
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return z.toISOString().slice(0, 10)
}

/** días que faltan desde hoy (negativo = vencido) */
export function diasHasta(f: string | null | undefined): number | null {
  if (!f) return null
  const hoy = new Date(hoyISO() + 'T00:00:00')
  const obj = new Date(f.slice(0, 10) + 'T00:00:00')
  return Math.round((obj.getTime() - hoy.getTime()) / 86400000)
}

export function normalizarPlaca(p: string): string {
  return p.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function normalizarWhatsapp(w: string): string {
  const n = (w || '').replace(/\D/g, '')
  return n.length === 8 ? '591' + n : n
}

export function enlaceWhatsapp(numero: string, mensaje: string): string {
  return `https://wa.me/${normalizarWhatsapp(numero)}?text=${encodeURIComponent(mensaje)}`
}

/** Convierte los mensajes de error de Supabase a algo entendible */
export function mensajeError(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e)
  if (m.includes('Invalid login credentials')) return 'Correo o contraseña incorrectos.'
  if (m.includes('User already registered')) return 'Ya existe un usuario con ese correo.'
  if (m.includes('Password should be at least')) return 'La contraseña debe tener al menos 6 caracteres.'
  if (m.includes('rate limit')) return 'Supabase bloqueó temporalmente el envío de correos. Revisa el punto "Confirm email" del checklist.'
  if (m.includes('duplicate key') && m.includes('placa')) return 'Ya existe un vehículo con esa placa.'
  if (m.includes('duplicate key') && m.includes('codigo')) return 'Ya existe un producto con ese código.'
  if (m.includes('duplicate key')) return 'Ese dato ya existe.'
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión con el servidor. Inténtalo cuando vuelva Internet.'
  if (m.includes('row-level security')) return 'Tu usuario no tiene permiso para hacer esto.'
  if (m.includes('tipo_kit_check')) return 'Tipo de kit no válido: usa 3.ª, 4.ª o 5.ª generación.'
  if (m.includes('Ya existe un usuario con el correo')) return 'Ya existe un usuario con ese correo.'
  if (m.includes('numeric field overflow')) return 'El número es demasiado grande. Revisa el monto o la cantidad.'
  if (m.includes('precio_no_negativo') || (m.includes('check constraint') && /precio|monto/.test(m))) return 'El precio o monto no puede ser negativo ni cero.'
  if (m.includes('_largo') || m.includes('_larga')) return 'El texto es demasiado largo. Acórtalo e inténtalo de nuevo.'
  if (m.includes('cantidad') && m.includes('check constraint')) return 'La cantidad debe ser mayor a 0.'
  if (m.includes('permission denied for function')) return 'Tu usuario no tiene permiso para hacer esto.'
  if (m.includes('invalid input syntax')) return 'Hay un dato con formato incorrecto (por ejemplo una fecha o un número).'
  return m
}
