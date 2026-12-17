import { Navigate, Route, Routes } from 'react-router-dom'
import RutaProtegida from './RutaProtegida'
import Layout from '../components/Layout'
import Login from '../pages/Login'
import Inicio from '../pages/Inicio'
import Vehiculos from '../pages/Vehiculos'
import VehiculoDetalle from '../pages/VehiculoDetalle'
import ImportarClientes from '../pages/ImportarClientes'
import Inventario from '../pages/inventario/Inventario'
import Programa from '../pages/programa/Programa'
import Compras from '../pages/compras/Compras'
import GastosFijosPagos from '../pages/gastos/GastosFijosPagos'
import Flujo from '../pages/flujo/Flujo'
import Personal from '../pages/personal/Personal'
import Metas from '../pages/metas/Metas'
import Alertas from '../pages/alertas/Alertas'
import Reportes from '../pages/reportes/Reportes'
import NoEncontrada from '../pages/NoEncontrada'
import Usuarios from '../pages/admin/Usuarios'
import Configuracion from '../pages/admin/Configuracion'
import Identidad from '../pages/admin/Identidad'
import Respaldos from '../pages/admin/Respaldos'
import AuditoriaPagina from '../pages/admin/Auditoria'
import Manuales from '../pages/admin/Manuales'
import MiCuenta from '../pages/MiCuenta'
import Ordenes from '../pages/ordenes/Ordenes'
import NuevaOrden from '../pages/ordenes/NuevaOrden'
import NuevaVenta from '../pages/ordenes/NuevaVenta'
import OrdenDetalle from '../pages/ordenes/OrdenDetalle'
import Caja from '../pages/caja/Caja'
import PorAvisar from '../pages/seguimiento/PorAvisar'
import Costos from '../pages/costos/Costos'
import Finanzas from '../pages/finanzas/Finanzas'
import Rentabilidad from '../pages/rentabilidad/Rentabilidad'

/** Ruta que exige permiso de VER el módulo indicado */
const conPermiso = (modulo: string, elemento: JSX.Element) => (
  <Route element={<RutaProtegida modulo={modulo} />}>{elemento}</Route>
)

export default function AppRouter() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route element={<RutaProtegida />}>
        <Route element={<Layout />}>
          <Route path="/" element={<Inicio />} />
          <Route path="/mi-cuenta" element={<MiCuenta />} />

          {conPermiso('vehiculos', <>
            <Route path="/vehiculos" element={<Vehiculos />} />
            <Route path="/vehiculos/importar" element={<ImportarClientes />} />
            <Route path="/vehiculos/:id" element={<VehiculoDetalle />} />
          </>)}
          {conPermiso('inventario', <Route path="/inventario" element={<Inventario />} />)}
          {conPermiso('inventario', <Route path="/inventario/conteo" element={<Navigate to="/inventario?p=conteo" replace />} />)}
          {conPermiso('ordenes', <>
            <Route path="/ordenes" element={<Ordenes />} />
            {/* el técnico y el ayudante no abren órdenes (la base de datos tampoco se lo permite) */}
            <Route element={<RutaProtegida roles={['socio', 'secretaria']} />}>
              <Route path="/ordenes/nueva" element={<NuevaOrden />} />
              <Route path="/ordenes/venta" element={<NuevaVenta />} />
            </Route>
            <Route path="/ordenes/:id" element={<OrdenDetalle />} />
          </>)}
          {conPermiso('caja', <Route path="/caja" element={<Caja />} />)}
          {conPermiso('seguimiento', <Route path="/seguimiento" element={<PorAvisar />} />)}
          {conPermiso('alertas', <Route path="/alertas" element={<Alertas />} />)}
          {conPermiso('programa', <Route path="/programa" element={<Programa />} />)}
          {conPermiso('compras', <Route path="/compras" element={<Compras />} />)}
          {conPermiso('gastos_fijos', <Route path="/gastos-fijos" element={<GastosFijosPagos />} />)}
          {conPermiso('flujo', <Route path="/flujo" element={<Flujo />} />)}
          {conPermiso('personal', <Route path="/personal" element={<Personal />} />)}
          {conPermiso('metas', <Route path="/metas" element={<Metas />} />)}
          {conPermiso('reportes', <Route path="/reportes" element={<Reportes />} />)}
          {conPermiso('finanzas', <Route path="/finanzas" element={<Finanzas />} />)}
          {conPermiso('rentabilidad', <Route path="/rentabilidad" element={<Rentabilidad />} />)}

          {/* manuales: el socio ve todos; cada usuario ve el de su rol */}
          <Route path="/manuales" element={<Manuales />} />

          <Route element={<RutaProtegida roles={['socio']} />}>
            <Route path="/admin" element={<Navigate to="/admin/usuarios" replace />} />
            <Route path="/admin/usuarios" element={<Usuarios />} />
            <Route path="/admin/configuracion" element={<Configuracion />} />
            <Route path="/admin/identidad" element={<Identidad />} />
            <Route path="/admin/respaldos" element={<Respaldos />} />
            <Route path="/auditoria" element={<AuditoriaPagina />} />
            <Route path="/costos" element={<Costos />} />
          </Route>

          <Route path="*" element={<NoEncontrada />} />
        </Route>
      </Route>
    </Routes>
  )
}
