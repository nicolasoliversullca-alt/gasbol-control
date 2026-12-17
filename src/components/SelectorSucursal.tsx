import { useEffect, useState } from 'react'
import { useAuth } from '../hooks/useAuth'

/** El socio elige con qué sucursal trabajar; los demás usan la suya. Se recuerda en el navegador. */
export function useSucursalTrabajo(): [string, (id: string) => void] {
  const { perfil, sucursales } = useAuth()
  const [id, setId] = useState<string>(() => {
    try { return localStorage.getItem('gasbol-sucursal') ?? '' } catch { return '' }
  })
  useEffect(() => {
    if (perfil && perfil.rol !== 'socio') { setId(perfil.sucursal_id ?? ''); return }
    if (sucursales.length && !sucursales.some((s) => s.id === id)) setId(sucursales[0].id)
  }, [perfil, sucursales, id])
  const cambiar = (nuevo: string) => {
    setId(nuevo)
    try { localStorage.setItem('gasbol-sucursal', nuevo) } catch { /* sin almacenamiento */ }
  }
  return [id, cambiar]
}

export default function SelectorSucursal({ valor, cambiar }: { valor: string; cambiar: (id: string) => void }) {
  const { perfil, sucursales, nombreSucursal } = useAuth()
  if (perfil?.rol !== 'socio') return <span className="chip">{nombreSucursal(valor)}</span>
  return (
    <select value={valor} onChange={(e) => cambiar(e.target.value)} style={{ width: 'auto', fontWeight: 700 }} aria-label="Sucursal">
      {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
    </select>
  )
}
