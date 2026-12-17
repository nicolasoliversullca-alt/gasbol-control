import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { bs, mensajeError } from '../../lib/formato'
import { subirComprobante } from '../../lib/archivos'
import Modal from '../../components/Modal'
import Aviso from '../../components/Aviso'
import type { CompraFila } from '../../types'

interface It { id: string; cantidad: number; costo_unitario: number; descuento: number; productos: { nombre: string; lleva_serie: boolean } | null }
interface Cuenta { id: string; nombre: string; activa: boolean }

/** Devolver mercadería al proveedor: sale del stock y el proveedor da una nota de crédito o devuelve el dinero */
export default function DevolverProveedor({ compra, onCerrar, onListo }: { compra: CompraFila; onCerrar: () => void; onListo: (m: string) => void }) {
  const [items, setItems] = useState<It[]>([])
  const [cant, setCant] = useState<Record<string, string>>({})
  const [series, setSeries] = useState<Record<string, string>>({})
  const [forma, setForma] = useState<'nota_credito' | 'cuenta' | 'ninguna'>(Number(compra.saldo) > 0 ? 'nota_credito' : 'cuenta')
  const [cuenta, setCuenta] = useState('')
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [motivo, setMotivo] = useState('')
  const [foto, setFoto] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    supabase.from('compra_items').select('id, cantidad, costo_unitario, descuento, productos(nombre, lleva_serie)').eq('compra_id', compra.id)
      .then(({ data }) => setItems((data as unknown as It[]) ?? []))
    supabase.rpc('cuentas_con_saldo').then(({ data }) => setCuentas(((data as Cuenta[]) ?? []).filter((c) => c.activa)))
  }, [compra.id])
  const factor = Number(compra.monto_total) / Math.max(items.reduce((a, i) => a + i.cantidad * i.costo_unitario - Number(i.descuento), 0), 0.01)
  const unit = (i: It) => (i.cantidad * i.costo_unitario - Number(i.descuento)) / i.cantidad * factor
  const total = items.reduce((a, i) => a + (Number(cant[i.id]) || 0) * unit(i), 0)

  async function guardar(e: FormEvent) {
    e.preventDefault(); setError(''); setOcupado(true)
    try {
      const comprobante = foto ? await subirComprobante('compras', foto) : null
      const sel = items.filter((i) => Number(cant[i.id]) > 0)
      if (!sel.length) throw new Error('Escribe cuántas unidades se devuelven')
      const { error } = await supabase.rpc('registrar_devolucion_proveedor', { p: {
        compra_id: compra.id, motivo, forma, cuenta_id: forma === 'cuenta' ? cuenta : null, comprobante,
        items: sel.map((i) => ({ compra_item_id: i.id, cantidad: Number(cant[i.id]), series: (series[i.id] ?? '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean) })),
      } })
      if (error) throw error
      onListo('Devolución registrada: la mercadería salió del stock' + (forma === 'nota_credito' ? ' y se rebajó lo que se le debe al proveedor.' : '.'))
    } catch (er) { setError(mensajeError(er)) } finally { setOcupado(false) }
  }
  return (
    <Modal titulo={`Devolver al proveedor · compra N° ${compra.numero}`} onCerrar={onCerrar}>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <form onSubmit={guardar}>
        <table><thead><tr><th>Producto</th><th className="num">Comprado</th><th className="num">Valor c/u</th><th className="num">Devolver</th></tr></thead>
          <tbody>{items.map((i) => <tr key={i.id}><td>{i.productos?.nombre}
            {i.productos?.lleva_serie && Number(cant[i.id]) > 0 && <input style={{ marginTop: 4 }} placeholder="Series que se devuelven, separadas por coma" value={series[i.id] ?? ''} onChange={(e) => setSeries({ ...series, [i.id]: e.target.value })} />}</td>
            <td className="num">{i.cantidad}</td><td className="num">{bs(unit(i))}</td>
            <td className="num"><input type="number" min="0" max={i.cantidad} step="1" style={{ width: 70 }} value={cant[i.id] ?? ''} onChange={(e) => setCant({ ...cant, [i.id]: e.target.value })} /></td></tr>)}</tbody>
          <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={3}>Valor de la devolución</td><td className="num">{bs(total)}</td></tr></tfoot></table>
        <div className="campos">
          <div className="campo ancho"><label>Motivo *</label><input required value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: llegaron fallados" /></div>
          <div className="campo ancho"><label>¿Qué hace el proveedor? *</label>
            <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={forma === 'nota_credito'} onChange={() => setForma('nota_credito')} />Nota de crédito: se rebaja de lo que le debemos (saldo actual {bs(compra.saldo)})</label>
            <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={forma === 'cuenta'} onChange={() => setForma('cuenta')} />Devuelve el dinero a una cuenta del banco</label>
            <label style={{ fontWeight: 400, display: 'block' }}><input type="radio" style={{ width: 'auto', marginRight: 6 }} checked={forma === 'ninguna'} onChange={() => setForma('ninguna')} />Solo se lleva la mercadería (repone después)</label></div>
          {forma === 'cuenta' && <div className="campo"><label>Cuenta *</label><select required value={cuenta} onChange={(e) => setCuenta(e.target.value)}><option value="">Elegir…</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>}
          <div className="campo"><label>Foto de la nota o recibo</label><input type="file" accept="image/*,application/pdf" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} /></div>
        </div>
        <div className="acciones"><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar devolución'}</button><button type="button" className="sec" onClick={onCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  )
}
