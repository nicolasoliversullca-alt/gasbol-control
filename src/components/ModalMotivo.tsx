import { useState, type FormEvent } from 'react'
import Modal from './Modal'

/** Pide un motivo antes de anular algo (nada se borra) */
export default function ModalMotivo({ titulo, ayuda, onConfirmar, onCerrar, boton = 'Anular' }: {
  titulo: string; ayuda?: string; boton?: string
  onConfirmar: (motivo: string) => Promise<void> | void; onCerrar: () => void
}) {
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  async function enviar(e: FormEvent) {
    e.preventDefault()
    setEnviando(true)
    try { await onConfirmar(motivo.trim()) } finally { setEnviando(false) }
  }
  return (
    <Modal titulo={titulo} onCerrar={onCerrar}>
      <form onSubmit={enviar}>
        <label>Motivo *</label>
        <textarea required rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus />
        <p className="ayuda">{ayuda ?? 'No se borra: queda registrado con tu nombre, la fecha y la hora.'}</p>
        <div className="acciones"><button disabled={enviando}>{boton}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}
