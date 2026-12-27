import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Custodio } from './Custodio.tsx'
import { ENSAYO, invitacion } from './api.ts'
import '@fontsource-variable/inter'
import './estilos.css'

// Quien vota no descarga el código de administración.
const Admin = lazy(() => import('./admin/Admin.tsx'))

const leer = () => {
  const { hash, href } = location
  const alta = /^#alta-admin=([\w-]+)$/.exec(hash)?.[1]
  // Los enlaces de un solo uso no quedan en la barra ni en el historial.
  if (alta) history.replaceState(null, '', '#admin')
  const ensayo = ENSAYO && /^#ensayo=([\w-]+)$/.exec(hash)?.[1]
  if (ensayo) {
    invitacion.guardar(ensayo)
    history.replaceState(null, '', location.pathname)
  }
  if (hash.startsWith('#custodio=')) {
    history.replaceState(null, '', '#custodio')
    return { t: 'custodio', enlace: href } as const
  }
  return hash === '#admin' || alta ? { t: 'admin', alta } as const : { t: 'app' } as const
}
const inicial = leer()

function Raiz() {
  const [v, setV] = useState<ReturnType<typeof leer>>(inicial)
  useEffect(() => {
    const cambio = () => setV(leer())
    window.addEventListener('hashchange', cambio)
    return () => window.removeEventListener('hashchange', cambio)
  }, [])
  if (v.t === 'custodio') return <Custodio enlace={v.enlace} />
  if (v.t === 'admin') return <Suspense fallback={<main><p>Cargando…</p></main>}><Admin alta={v.alta} /></Suspense>
  // Otra invitación es otra persona: la aplicación empieza de cero.
  return <App key={invitacion.leer()} />
}
// Mientras la persona lee, se adelanta la descarga de lo que va a necesitar para votar.
addEventListener('load', () => setTimeout(() => void import('./cifrado.ts').catch(() => {}), 500))
createRoot(document.getElementById('app')!).render(<StrictMode><Raiz /></StrictMode>)
