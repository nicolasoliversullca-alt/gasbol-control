import { useEffect, useState } from 'react'
import { prepararImagen } from '../lib/identidad'
import { mensajeError } from '../lib/formato'

/** Elegir una imagen del dispositivo y verla antes de guardar (PNG, JPG o SVG; hasta 5 MB) */
export default function ElegirImagen({ actual, alElegir, alto = 140, oscuro = false, ajuste = 'contain', texto = 'Elegir imagen' }: {
  actual: string | null; alElegir: (f: File | null) => void; alto?: number; oscuro?: boolean; ajuste?: string; texto?: string
}) {
  const [vista, setVista] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => () => { if (vista) URL.revokeObjectURL(vista) }, [vista])
  async function elegir(f: File | undefined) {
    setError('')
    if (!f) return
    try {
      const lista = await prepararImagen(f)
      setVista(URL.createObjectURL(lista)); alElegir(lista)
    } catch (e) { setError(mensajeError(e)); alElegir(null) }
  }
  const src = vista ?? actual
  return (
    <div>
      <div className={'vista-imagen' + (oscuro ? ' oscuro' : '')} style={{ height: alto }}>
        {src ? <img src={src} alt="Vista previa" style={{ objectFit: ajuste === 'cover' ? 'cover' : 'contain' }} /> : <span className="ayuda">Sin imagen</span>}
        {vista && <span className="chip amarillo nueva">Vista previa · falta guardar</span>}
      </div>
      <div className="acciones" style={{ marginTop: 8 }}>
        <label className="boton sec chico" style={{ margin: 0 }}>
          {texto}
          <input type="file" accept="image/png,image/jpeg,image/svg+xml,.svg" style={{ display: 'none' }} onChange={(e) => { elegir(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        {vista && <button type="button" className="sec chico" onClick={() => { setVista(null); alElegir(null) }}>Descartar</button>}
      </div>
      {error && <div className="aviso error" style={{ marginTop: 8 }}>{error}</div>}
    </div>
  )
}
