import { bs } from '../lib/formato'

export interface ResumenCaja {
  // efectivo
  saldo_inicial: number; efectivo: number; depositos_banco: number; pagos_efectivo: number; repos_efectivo: number
  salidas_efectivo: number; esperado: number
  // cuenta QR de la sucursal
  cuenta_qr: string | null; qr: number; deposito: number; qr_saldo_inicial: number; qr_entradas: number; qr_salidas: number
  qr_pagos: number; qr_repos: number; qr_otras_salidas: number; qr_esperado: number
  // caja chica
  cc_saldo_inicial: number; cc_gastos: number; cc_reposiciones: number; cc_repos_efectivo: number; cc_repos_qr: number
  cc_repos_externo: number; cc_saldo_final: number
}

/** Saldos del día en 3 columnas (efectivo, QR, caja chica) × 4 filas (inicial, entra, sale, final) */
export default function CuadroCaja({ r }: { r: ResumenCaja }) {
  return (
    <div className="cuadro-caja">
      <div className="col efectivo">
        <div className="celda"><div className="etq">Saldo inicial en efectivo</div><div className="valor">{bs(r.saldo_inicial)}</div></div>
        <div className="celda"><div className="etq">Efectivo cobrado hoy</div><div className="valor">{bs(r.efectivo)}</div></div>
        <div className="celda"><div className="etq">Pagos en efectivo de hoy</div><div className="valor">{bs(r.salidas_efectivo)}</div>
        </div>
        <div className="celda final"><div className="etq">Saldo final en efectivo</div><div className="valor">{bs(r.esperado)}</div></div>
      </div>
      <div className="col qr">
        <div className="celda"><div className="etq">Saldo inicial en QR</div><div className="valor">{bs(r.qr_saldo_inicial)}</div>
        </div>
        <div className="celda"><div className="etq">QR cobrado hoy</div><div className="valor">{bs(r.qr)}</div>
        </div>
        <div className="celda"><div className="etq">Pagos en QR de hoy</div><div className="valor">{bs(r.qr_salidas)}</div>
        </div>
        <div className="celda final"><div className="etq">Saldo final en QR</div><div className="valor">{bs(r.qr_esperado)}</div></div>
      </div>
      <div className="col chica">
        <div className="celda"><div className="etq">Saldo inicial en caja chica</div><div className="valor">{bs(r.cc_saldo_inicial)}</div></div>
        <div className="celda"><div className="etq">Gastado de caja chica hoy</div><div className="valor">{bs(r.cc_gastos)}</div></div>
        <div className="celda"><div className="etq">Reposición de caja chica</div><div className="valor">{bs(r.cc_reposiciones)}</div>
        </div>
        <div className="celda final"><div className="etq">Saldo final en caja chica</div><div className="valor">{bs(r.cc_saldo_final)}</div></div>
      </div>
    </div>
  )
}
