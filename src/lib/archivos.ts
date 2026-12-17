import { supabase } from './supabase'

/** Sube un archivo al almacenamiento de comprobantes y devuelve su ruta */
export async function subirComprobante(carpeta: string, f: File): Promise<string> {
  const ext = (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
  const ruta = `${carpeta}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('comprobantes').upload(ruta, f, { contentType: f.type || undefined })
  if (error) throw error
  return ruta
}

/** Abre un comprobante guardado (enlace temporal de 5 minutos) */
export async function verComprobante(ruta: string) {
  const { data, error } = await supabase.storage.from('comprobantes').createSignedUrl(ruta, 300)
  if (error) throw error
  window.open(data.signedUrl, '_blank')
}
