import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { fechaHora } from '../../lib/formato'
import type { Auditoria as Aud } from '../../types'

const TABLAS = ['', 'clientes', 'vehiculos', 'profiles', 'productos', 'stock', 'servicios', 'sucursales', 'configuracion']
const OCULTOS = new Set(['id', 'creado', 'creado_por', 'actualizado'])

function cambios(a: Aud): string {
  if (a.accion === 'crear') {
    const d = a.despues ?? {}
    return String(d.nombre ?? d.placa ?? d.codigo ?? d.email ?? '')
  }
  if (!a.antes || !a.despues) return ''
  return Object.keys(a.despues)
    .filter((k) => !OCULTOS.has(k) && JSON.stringify(a.antes![k]) !== JSON.stringify(a.despues![k]))
    .map((k) => `${k}: ${a.antes![k] ?? '—'} → ${a.despues![k] ?? '—'}`)
    .join(' · ')
}

export default function Auditoria() {
  const [filas, setFilas] = useState<Aud[]>([])
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [tabla, setTabla] = useState('')

  useEffect(() => {
    ;(async () => {
      let q = supabase.from('auditoria').select('*').order('fecha', { ascending: false }).limit(300)
      if (tabla) q = q.eq('tabla', tabla)
      const { data } = await q
      setFilas((data as Aud[]) ?? [])
      const { data: us } = await supabase.from('profiles').select('id, nombre')
      setNombres(Object.fromEntries((us ?? []).map((u) => [u.id, u.nombre ?? ''])))
    })()
  }, [tabla])

  return (
    <>
      <div className="encabezado">
        <div><h1>Auditoría</h1><p>Últimos 300 cambios: quién, qué y cuándo</p></div>
        <select value={tabla} onChange={(e) => setTabla(e.target.value)} style={{ width: 200 }}>
          {TABLAS.map((t) => <option key={t} value={t}>{t || 'Todas las tablas'}</option>)}
        </select>
      </div>
      <div className="tabla-env">
        <table>
          <thead><tr><th>Fecha</th><th>Usuario</th><th>Tabla</th><th>Acción</th><th>Detalle</th></tr></thead>
          <tbody>
            {filas.length === 0 ? <tr><td colSpan={5} className="vacio">Sin registros.</td></tr> : filas.map((a) => (
              <tr key={a.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(a.fecha)}</td>
                <td>{a.usuario ? nombres[a.usuario] ?? '—' : 'Sistema'}</td>
                <td>{a.tabla}</td>
                <td><span className={'chip ' + (a.accion === 'anular' ? 'rojo' : a.accion === 'crear' ? 'verde' : '')}>{a.accion}</span></td>
                <td style={{ fontSize: '.82rem' }}>{cambios(a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
