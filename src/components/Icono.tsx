import { useEffect, useRef } from 'react'
import { createElement, type IconNode } from 'lucide'
import * as L from 'lucide'

/** Iconos de una sola biblioteca (Lucide) para toda la app */
export const ICONOS = {
  inicio: L.House, particular: L.CarFront, mostrador: L.Store, nueva_orden: L.ClipboardPlus, vehiculos: L.Users, ordenes: L.Wrench, caja: L.Wallet, seguimiento: L.MessageCircle, alertas: L.Bell,
  programa: L.Landmark, inventario: L.Warehouse, compras: L.ShoppingCart, gastos_fijos: L.Receipt, flujo: L.ArrowLeftRight,
  finanzas: L.HandCoins, rentabilidad: L.TrendingUp, costos: L.Calculator, personal: L.IdCard, metas: L.Target, reportes: L.ChartColumnBig,
  usuarios: L.ShieldCheck, configuracion: L.Settings, auditoria: L.History, manuales: L.BookOpen, identidad: L.Palette, cuenta: L.CircleUser,
  proveedores: L.Truck, sucursales: L.Building2, cobrar: L.ArrowDownToLine, pagar: L.ArrowUpFromLine, productos: L.Package,
  respaldo: L.DatabaseBackup, salir: L.LogOut, menu: L.Menu,
  // acciones
  nuevo: L.Plus, guardar: L.Save, eliminar: L.Trash2, anular: L.Ban, editar: L.Pencil, aprobar: L.Check, cerrar: L.X,
  excel: L.FileSpreadsheet, pdf: L.FileText, descargar: L.Download, subir: L.Upload, imprimir: L.Printer, buscar: L.Search, ver: L.Eye,
  dinero: L.Banknote, devolver: L.Undo2, enviar: L.Send, recibir: L.PackageCheck, imagen: L.Image, copiar: L.Copy, restablecer: L.RotateCcw,
  lista: L.ClipboardList, correo: L.Mail, llave: L.KeyRound, tarjeta: L.CreditCard, porcentaje: L.Percent, whatsapp: L.MessageCircle, entrar: L.LogIn,
} satisfies Record<string, IconNode>
export type NombreIcono = keyof typeof ICONOS

export function nodoIcono(n: NombreIcono, tam = 18): SVGElement {
  const el = createElement(ICONOS[n], { width: tam, height: tam, 'stroke-width': 2, 'aria-hidden': 'true' }) as SVGElement
  el.classList.add('ico')
  return el
}

export default function Icono({ n, tam = 18, className }: { n: NombreIcono; tam?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => { const s = ref.current; if (!s) return; s.replaceChildren(nodoIcono(n, tam)) }, [n, tam])
  return <span ref={ref} className={'ico-env' + (className ? ' ' + className : '')} aria-hidden="true" />
}

// ---- Iconos automáticos para los botones según su texto (mismo estilo en toda la app) ----
const REGLAS: [RegExp, NombreIcono][] = [
  [/^\+|^nuev|^agregar|^crear|^otro producto/i, 'nuevo'], [/excel/i, 'excel'], [/pdf|planilla/i, 'pdf'], [/^descargar/i, 'descargar'],
  [/^guardar|^registrar compra|^confirmar|^aplicar/i, 'guardar'], [/^eliminar|^borrar|^quitar/i, 'eliminar'], [/^anular|^rechazar/i, 'anular'],
  [/^editar|^monto real|^presupuesto$|^precio$|^cambiar/i, 'editar'], [/^aprobar|^autorizar|^marcar (terminado|atendida)|^marcar con factura|^cerrar el conteo|^firmar/i, 'aprobar'],
  [/^cancelar|^cerrar$|^ahora no/i, 'cerrar'], [/^pagar|^registrar pago|^cobrar|pago del programa/i, 'dinero'], [/devol/i, 'devolver'],
  [/whatsapp/i, 'whatsapp'], [/por correo/i, 'correo'], [/^enviar|^avisar/i, 'enviar'], [/^recibir|^recibí/i, 'recibir'], [/^subir|^elegir imagen|^cambiar imagen/i, 'subir'],
  [/^buscar/i, 'buscar'], [/^ver |^historial|^hoja de funciones/i, 'ver'], [/^copiar/i, 'copiar'], [/olvidé/i, 'llave'], [/^restablecer contraseña|^restablecer$/i, 'llave'], [/^restablecer|^volver a|^deshacer|^usar el fondo de la empresa/i, 'restablecer'],
  [/respaldo ahora|^guardar una copia|^bajar/i, 'respaldo'], [/^restaurar|historial de respaldos/i, 'restablecer'], [/^seleccionar carpeta|^cambiar carpeta|^permitir|^elegir archivo/i, 'subir'], [/^entrar$/i, 'entrar'], [/^cerrar sesión/i, 'salir'], [/^imprimir/i, 'imprimir'], [/ajuste|traspaso|conteo|seguir contando|empezar/i, 'lista'],
]
export function iconoPara(texto: string): NombreIcono | null {
  const t = texto.trim()
  for (const [r, n] of REGLAS) if (r.test(t)) return n
  return null
}
/** Pone el icono que corresponde a cada botón que todavía no tiene (no toca pestañas ni la "×") */
export function iconizar(raiz: ParentNode) {
  raiz.querySelectorAll<HTMLElement>('button, a.boton, label.boton').forEach((b) => {
    if (b.dataset.ico || b.closest('.pestanas') || b.classList.contains('cerrar') || b.querySelector('svg')) return
    const n = iconoPara(b.textContent ?? '')
    b.dataset.ico = n ?? '-'
    if (!n) return
    // "+ Nuevo" → el icono reemplaza al signo +
    const primero = Array.from(b.childNodes).find((x) => x.nodeType === 3 && (x.textContent ?? '').trim())
    if (n === 'nuevo' && primero && /^\s*\+\s*/.test(primero.textContent ?? '')) primero.textContent = (primero.textContent ?? '').replace(/^\s*\+\s*/, '')
    b.prepend(nodoIcono(n, b.classList.contains('chico') ? 15 : 17))
  })
}
