import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { CuentaSimple } from '../types'

let cache: CuentaSimple[] | null = null

/** Cuentas activas para elegir dónde entró un depósito (por defecto la QR de la sucursal) */
export function useCuentasDeposito(sucursalId: string) {
  const [cuentas, setCuentas] = useState<CuentaSimple[]>(cache ?? [])
  useEffect(() => {
    if (cache) return
    supabase.rpc('cuentas_para_deposito').then(({ data }) => { cache = (data as CuentaSimple[]) ?? []; setCuentas(cache) })
  }, [])
  const porDefecto = cuentas.find((c) => c.tipo === 'qr_sucursal' && c.sucursal_id === sucursalId)?.id ?? ''
  return { cuentas, porDefecto }
}

export default function ElegirCuenta({ valor, cambiar, sucursalId, etiqueta = 'Cuenta donde se depositó' }: {
  valor: string; cambiar: (id: string) => void; sucursalId: string; etiqueta?: string
}) {
  const { cuentas, porDefecto } = useCuentasDeposito(sucursalId)
  useEffect(() => { if (!valor && porDefecto) cambiar(porDefecto) }, [porDefecto]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="campo"><label>{etiqueta} *</label>
      <select required value={valor} onChange={(e) => cambiar(e.target.value)}>
        <option value="">Elegir…</option>
        {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
      </select>
    </div>
  )
}
