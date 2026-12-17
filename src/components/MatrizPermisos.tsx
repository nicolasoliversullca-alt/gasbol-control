import { MODULOS_ASIGNABLES, permisosPorRol, type Nivel, type Permisos } from '../lib/permisos'
import type { Rol } from '../types'

/** Tabla para elegir, módulo por módulo, si el usuario no lo ve, solo lo ve o lo puede modificar */
export default function MatrizPermisos({ permisos, set, rol }: { permisos: Permisos; set: (p: Permisos) => void; rol: Rol }) {
  if (rol === 'socio') {
    return <p className="aviso info" style={{ margin: 0 }}>Los socios ven y modifican todos los módulos, incluidos Usuarios, Configuración y Auditoría.</p>
  }
  const cambiar = (clave: string, n: Nivel) => {
    const nuevo = { ...permisos }
    if (n === 'ninguno') delete nuevo[clave]
    else nuevo[clave] = n
    set(nuevo)
  }
  const todos = (n: Nivel) => {
    const nuevo: Permisos = {}
    if (n !== 'ninguno') MODULOS_ASIGNABLES.forEach((m) => { nuevo[m.clave] = n })
    set(nuevo)
  }
  return (
    <div>
      <div className="tabla-env">
        <table>
          <thead>
            <tr><th>Módulo</th><th style={{ textAlign: 'center' }}>Sin acceso</th><th style={{ textAlign: 'center' }}>Ver</th><th style={{ textAlign: 'center' }}>Ver y modificar</th></tr>
          </thead>
          <tbody>
            {MODULOS_ASIGNABLES.map((m) => {
              const actual: Nivel = permisos[m.clave] ?? 'ninguno'
              return (
                <tr key={m.clave}>
                  <td>
                    <strong>{m.titulo}</strong> {m.fase && <span className="chip">Fase {m.fase}</span>}
                    <div className="ayuda">Modificar: {m.ayuda}</div>
                  </td>
                  {(['ninguno', 'ver', 'editar'] as Nivel[]).map((n) => (
                    <td key={n} style={{ textAlign: 'center' }}>
                      <input type="radio" style={{ width: 18, height: 18 }} name={`perm-${m.clave}`} checked={actual === n} onChange={() => cambiar(m.clave, n)} aria-label={`${m.titulo}: ${n}`} />
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="acciones" style={{ marginTop: 8 }}>
        <button type="button" className="sec chico" onClick={() => set(permisosPorRol(rol))}>Usar los sugeridos del rol</button>
        <button type="button" className="sec chico" onClick={() => todos('ver')}>Todo solo ver</button>
        <button type="button" className="sec chico" onClick={() => todos('ninguno')}>Quitar todo</button>
      </div>
      <p className="ayuda">Usuarios, Configuración y Auditoría son solo de los socios. Algunas reglas siguen fijas aunque el módulo se pueda modificar: precios y costos los cambian solo los socios, el cierre de caja necesita la firma de un socio y anular registros es de socios.</p>
    </div>
  )
}
