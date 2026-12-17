import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { bs, fecha, mensajeError } from '../../lib/formato'
import Modal from '../../components/Modal'
import Aviso from '../../components/Aviso'
import type { ProveedorResumen } from '../../types'

interface Hist {
  compras: { numero: number; fecha: string; factura: string | null; tipo: string; estado: string; total: number; pagado: number; notas: number; saldo: number; vence: string | null }[]
  pagos: { fecha: string; compra: number; monto: number; origen: string; referencia: string | null; anulado: boolean }[]
  devoluciones: { numero: number; fecha: string; compra: number; monto: number; forma: string; motivo: string; anulado: boolean }[]
}

/** Ficha del proveedor: datos, saldo e historial de compras, pagos y devoluciones */
export default function FichaProveedor({ prov, onCerrar }: { prov: ProveedorResumen; onCerrar: () => void }) {
  const [h, setH] = useState<Hist | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'compras' | 'pagos' | 'devoluciones'>('compras')
  useEffect(() => {
    supabase.rpc('proveedor_historial', { p_proveedor: prov.id }).then(({ data, error }) => { if (error) setError(mensajeError(error)); setH(data as Hist) })
  }, [prov.id])
  return (
    <Modal titulo={prov.nombre} onCerrar={onCerrar}>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="resumen-factura">
        <div><span>Razón social</span><strong>{prov.razon_social ?? '—'}</strong></div>
        <div><span>NIT</span><strong>{prov.nit ?? '—'}</strong></div>
        <div><span>Contacto</span><strong>{prov.contacto ?? '—'}</strong>{prov.telefono && <span>{prov.telefono}</span>}</div>
        <div><span>Correo</span><strong>{prov.correo ?? '—'}</strong></div>
        <div><span>Dirección</span><strong>{prov.direccion ?? '—'}</strong></div>
        <div><span>Condición de pago</span><strong>{prov.condicion_pago === 'credito' ? `Crédito ${prov.dias_credito} días` : 'Contado'}</strong></div>
        <div><span>Comprado (aprobado)</span><strong>{bs(prov.comprado)}</strong></div>
        <div><span>Le debemos</span><strong style={{ color: Number(prov.vencido) > 0 ? 'var(--rojo)' : undefined }}>{bs(prov.saldo)}</strong>{Number(prov.vencido) > 0 && <span>vencido {bs(prov.vencido)}</span>}</div>
        <div><span>Estado</span><strong>{prov.activo ? 'Activo' : 'Inactivo'}</strong></div>
      </div>
      {prov.notas && <p className="ayuda">{prov.notas}</p>}
      <div className="pestanas">
        {(['compras', 'pagos', 'devoluciones'] as const).map((t) => <button key={t} className={tab === t ? 'activa' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)} ({h?.[t].length ?? 0})</button>)}
      </div>
      {!h ? <div className="cargando">Cargando…</div> : (
        <div className="tabla-env">
          {tab === 'compras' && <table><thead><tr><th>N°</th><th>Fecha</th><th>Factura</th><th>Estado</th><th className="num">Total</th><th className="num">Pagado</th><th className="num">Saldo</th><th>Vence</th></tr></thead>
            <tbody>{h.compras.map((c) => <tr key={c.numero} className={c.estado === 'aprobada' || c.estado === 'por_aprobar' ? '' : 'anulado'}><td>{c.numero}</td><td>{fecha(c.fecha)}</td><td>{c.factura ?? '—'}</td><td>{c.estado.replace('_', ' ')}</td>
              <td className="num">{bs(c.total)}</td><td className="num">{bs(c.pagado)}{Number(c.notas) > 0 && <div className="ayuda">+ nota {bs(c.notas)}</div>}</td><td className="num"><strong>{c.estado === 'aprobada' ? bs(c.saldo) : '—'}</strong></td><td>{fecha(c.vence)}</td></tr>)}</tbody></table>}
          {tab === 'pagos' && <table><thead><tr><th>Fecha</th><th>Compra</th><th className="num">Monto</th><th>Desde</th><th>Referencia</th></tr></thead>
            <tbody>{h.pagos.map((x, i) => <tr key={i} className={x.anulado ? 'anulado' : ''}><td>{fecha(x.fecha)}</td><td>N° {x.compra}</td><td className="num">{bs(x.monto)}</td><td>{x.origen === 'cuenta' ? 'Banco' : 'Caja'}</td><td>{x.referencia ?? '—'}</td></tr>)}</tbody></table>}
          {tab === 'devoluciones' && <table><thead><tr><th>N°</th><th>Fecha</th><th>Compra</th><th className="num">Monto</th><th>Cómo</th><th>Motivo</th></tr></thead>
            <tbody>{h.devoluciones.map((x) => <tr key={x.numero} className={x.anulado ? 'anulado' : ''}><td>{x.numero}</td><td>{fecha(x.fecha)}</td><td>N° {x.compra}</td><td className="num">{bs(x.monto)}</td>
              <td>{x.forma === 'nota_credito' ? 'Nota de crédito' : x.forma === 'cuenta' ? 'Dinero al banco' : 'Solo mercadería'}</td><td>{x.motivo}</td></tr>)}</tbody></table>}
        </div>
      )}
      <div className="acciones"><button className="sec" onClick={onCerrar}>Cerrar</button></div>
    </Modal>
  )
}
