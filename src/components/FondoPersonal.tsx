import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { useIdentidad } from '../hooks/useIdentidad'
import { subirImagen, urlPublica } from '../lib/identidad'
import { mensajeError } from '../lib/formato'
import ElegirImagen from './ElegirImagen'
import Aviso from './Aviso'

/** El usuario elige su propio fondo de trabajo (no cambia nada de la empresa ni de los demás) */
export default function FondoPersonal({ alTerminar }: { alTerminar?: (m: string) => void }) {
  const { perfil, recargar } = useAuth()
  const { fondo } = useIdentidad()
  const [archivo, setArchivo] = useState<File | null>(null)
  const [ajuste, setAjuste] = useState<'cover' | 'contain' | 'auto'>(perfil?.fondo_ajuste ?? 'cover')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  if (!perfil) return null
  const actual = urlPublica(perfil.fondo_personal)

  async function guardar() {
    setError(''); setOcupado(true)
    try {
      const ruta = archivo ? await subirImagen(`usuarios/${perfil!.id}`, archivo) : perfil!.fondo_personal ?? null
      const { error } = await supabase.rpc('guardar_mi_fondo', { p_ruta: ruta, p_ajuste: ajuste })
      if (error) throw error
      await recargar(); setArchivo(null)
      alTerminar?.('Tu fondo de trabajo quedó guardado.')
    } catch (e) { setError(mensajeError(e)) } finally { setOcupado(false) }
  }
  async function usarEmpresa() {
    setOcupado(true)
    const { error } = await supabase.rpc('guardar_mi_fondo', { p_ruta: null, p_ajuste: 'cover' })
    setOcupado(false)
    if (error) return setError(mensajeError(error))
    await recargar(); setArchivo(null); alTerminar?.('Ahora usas el fondo de la empresa.')
  }
  return (
    <div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <ElegirImagen actual={actual ?? fondo} alElegir={setArchivo} alto={170} ajuste={ajuste} texto={actual ? 'Cambiar imagen' : 'Elegir imagen'} />
      {!actual && !archivo && <p className="ayuda">Ahora ves el fondo de la empresa{fondo ? '' : ' (todavía no tiene uno)'}.</p>}
      <div className="campo" style={{ maxWidth: 280, marginTop: 10 }}><label>Cómo se acomoda</label>
        <select value={ajuste} onChange={(e) => setAjuste(e.target.value as 'cover')}>
          <option value="cover">Cubrir toda la pantalla</option><option value="contain">Imagen completa</option><option value="auto">Tamaño original, centrada</option>
        </select></div>
      <div className="acciones">
        <button type="button" disabled={ocupado || (!archivo && !actual)} onClick={guardar}>{ocupado ? 'Guardando…' : 'Guardar mi fondo'}</button>
        {actual && <button type="button" className="sec" disabled={ocupado} onClick={usarEmpresa}>Usar el fondo de la empresa</button>}
      </div>
      <p className="ayuda">Solo cambia tu pantalla. Los colores, el logo y el fondo de los demás no cambian.</p>
    </div>
  )
}
