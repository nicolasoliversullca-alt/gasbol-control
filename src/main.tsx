import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './hooks/useAuth'
import { IdentidadProvider } from './hooks/useIdentidad'
import AppRouter from './routes/AppRouter'
import { faltaConfiguracion } from './lib/supabase'
import './index.css'

function FaltaConfig() {
  return (
    <div className="centro">
      <div className="tarjeta" style={{ maxWidth: 520 }}>
        <h2>Falta conectar Supabase</h2>
        <p>Faltan los dos datos de tu proyecto de Supabase (Project URL y clave pública). Hay dos formas:</p>
        <ul>
          <li>Si subiste la <strong>carpeta ya armada</strong>: ábrela, edita <code>config.js</code> con el Bloc de notas, pega los dos datos y vuelve a subir la carpeta.</li>
          <li>Si Netlify arma la app: agrega las variables <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_ANON_KEY</code> y vuelve a desplegar.</li>
        </ul>
      </div>
    </div>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {faltaConfiguracion ? (
      <FaltaConfig />
    ) : (
      <BrowserRouter>
        <IdentidadProvider>
          <AuthProvider>
            <AppRouter />
          </AuthProvider>
        </IdentidadProvider>
      </BrowserRouter>
    )}
  </React.StrictMode>,
)

// Funcionamiento sin Internet: la app queda guardada en el equipo (solo en el sitio publicado)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
  // si el navegador lo permite, avisa cuando vuelve la conexión aunque la app esté en segundo plano
  window.addEventListener('gasbol:pendiente', () => {
    navigator.serviceWorker.ready
      .then((r) => (r as ServiceWorkerRegistration & { sync?: { register: (t: string) => Promise<void> } }).sync?.register('gasbol-sync'))
      .catch(() => {})
  })
}
