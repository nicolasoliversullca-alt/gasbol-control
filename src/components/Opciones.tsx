/** Opciones de una lista; si el valor actual ya no está activo, igual se muestra */
export default function Opciones({ lista, actual }: { lista: string[]; actual: string }) {
  return (
    <>
      <option value="">—</option>
      {actual && !lista.includes(actual) && <option value={actual}>{actual} (inactivo)</option>}
      {lista.map((x) => <option key={x} value={x}>{x}</option>)}
    </>
  )
}
