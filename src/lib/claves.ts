import { identidadActual } from './identidad'
import { normalizarWhatsapp } from './formato'

/** Contraseña temporal legible, igual que la de la base de datos: KmTr-4829-pWxe */
export function generarClave(): string {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz', numeros = '23456789'
  const b = crypto.getRandomValues(new Uint8Array(12))
  const t = (desde: number, set: string) => Array.from(b.slice(desde, desde + 4), (x) => set[x % set.length]).join('')
  return `${t(0, letras)}-${t(4, numeros)}-${t(8, letras)}`
}

export const enlaceApp = () => window.location.origin

export function mensajeCredenciales(nombre: string, correo: string, clave: string, nuevo: boolean) {
  const emp = identidadActual.empresa.nombre
  const saludo = nombre ? `Hola ${nombre.split(' ')[0]}` : 'Hola'
  return `${saludo}, ${nuevo ? `te creamos una cuenta en la app de control de ${emp}` : `te restablecimos la contraseña de la app de control de ${emp}`}.

Entra aquí: ${enlaceApp()}
Usuario: ${correo}
Contraseña temporal: ${clave}

Al entrar, la app te pedirá que elijas tu propia contraseña (mínimo 8 caracteres, con letras y números). No compartas tu contraseña con nadie.`
}
export const asuntoCredenciales = (nuevo: boolean) => `${identidadActual.empresa.nombre} · ${nuevo ? 'Tu usuario para la app de control' : 'Tu nueva contraseña temporal'}`

/** Abre Gmail con el mensaje ya escrito (solo falta presionar Enviar) */
export const urlGmail = (para: string, asunto: string, cuerpo: string) =>
  `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(para)}&su=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`
/** Abre WhatsApp con el mensaje ya escrito; sin número, WhatsApp deja elegir el contacto */
export const urlWhatsapp = (tel: string, cuerpo: string) => {
  const n = normalizarWhatsapp(tel)
  return `https://wa.me/${n.length >= 8 ? n : ''}?text=${encodeURIComponent(cuerpo)}`
}
