import type { Consulta } from '@appvotar/cripto'
import { lazy, Suspense, useEffect, useState } from 'react'
import { api, ENSAYO, ErrorApi, invitacion, type Resumen } from './api.ts'
import { Ingreso } from './Ingreso.tsx'
import { Resultados } from './Resultados.tsx'
import { fecha, paraQuien, usoDeDatos } from './textos.ts'
import { alEnviar, Boton, Campo, Error_, Pantalla, Simulacion, useAccion } from './ui.tsx'
import { Votar } from './Votar.tsx'

// En el ensayo el panel ni siquiera se incluye en la página.
const PanelDemo = import.meta.env.MODE === 'ensayo' ? null : lazy(() => import('./PanelDemo.tsx').then((m) => ({ default: m.PanelDemo })))

type Vista =
  | { t: 'inicio' }
  | { t: 'ingreso'; id: string }
  | { t: 'votar'; consulta: Consulta }
  | { t: 'comprobante'; id: string; codigo: string; yaHabiaVotado: boolean }
  | { t: 'buscar'; id: string }
  | { t: 'resultados'; id: string }
  | { t: 'panel' }

const SITUACION = {
  programada: 'Todavía no abrió.', abierta: '', cerrando: 'Esta consulta ya cerró.', cerrada: 'Esta consulta ya cerró.', cancelada: 'Esta consulta fue cancelada.',
}

export function App() {
  const [vista, setVista] = useState<Vista>({ t: 'inicio' })
  const [consultas, setConsultas] = useState<Resumen[]>()
  const [email, setEmail] = useState<string>()
  const { ocupado, error, ejecutar } = useAccion()

  // El botón "atrás" del celular vuelve al inicio en lugar de salir de la aplicación.
  // En el historial no se guarda ningún dato de la votación.
  useEffect(() => {
    const atras = () => {
      setVista({ t: 'inicio' })
      // La consulta pudo haber cerrado. Va aparte de `ejecutar` para no borrar un aviso en pantalla.
      api.consultas().then(setConsultas, () => {})
    }
    window.addEventListener('popstate', atras)
    return () => window.removeEventListener('popstate', atras)
  }, [])
  const ir = (v: Vista) => {
    if (v.t !== 'inicio' && !history.state?.dentro) history.pushState({ dentro: true }, '')
    setVista(v)
  }
  const inicio = () => (history.state?.dentro ? history.back() : setVista({ t: 'inicio' }))

  const cargar = () => ejecutar(async () => {
    const [lista, sesion] = await Promise.all([api.consultas(), api.sesion()])
    setConsultas(lista)
    setEmail(sesion.email)
  })
  useEffect(() => void cargar(), [])

  /** Con sesión: muestra el comprobante si ya votó, o la boleta si todavía no. */
  const participar = async (id: string) => {
    try {
      const { permiso } = await api.permiso(id)
      const { comprobante } = await api.estado(permiso)
      if (comprobante) return ir({ t: 'comprobante', id, codigo: comprobante, yaHabiaVotado: true })
      ir({ t: 'votar', consulta: (await api.consulta(id)).consulta })
    } catch (e) {
      if (!(e instanceof ErrorApi) || e.codigo !== 'sin-sesion') throw e
      setEmail(undefined)
      ir({ t: 'ingreso', id })
    }
  }
  const salir = () => ejecutar(async () => {
    await api.salir()
    setEmail(undefined)
    inicio()
  })

  const contenido = () => {
    switch (vista.t) {
      case 'inicio':
        return (
          <Pantalla titulo="Tu opinión cuenta, y es secreta">
            <Error_>{error}</Error_>
            {ENSAYO && (invitacion.leer()
              ? <p>Este es un ensayo. Vas a votar como una persona inventada, así que no hace falta ningún dato tuyo.</p>
              : <p className="aviso">Este es un ensayo con invitación. Para participar, abrí el enlace que te enviaron.</p>)}
            {!consultas && (error ? <Boton onClick={cargar}>Reintentar</Boton> : <p>Cargando…</p>)}
            {consultas?.map((c) => (
              <article key={c.id}>
                <h2>{c.titulo}</h2>
                <p>{c.descripcion}</p>
                <p className="ayuda">Organiza: {c.organizador}</p>
                <p className="ayuda">{paraQuien(c.requisitos)} {usoDeDatos(c.desagregacion)}</p>
                <p className="ayuda">{c.fase === 'programada' ? `Abre: ${fecha(c.abre)}` : `Cierra: ${fecha(c.cierra)}`}</p>
                {c.fase === 'abierta'
                  ? <Boton ocupado={ocupado} onClick={() => ejecutar(() => participar(c.id))}>Participar</Boton>
                  : <p><strong>{SITUACION[c.fase]}</strong>{c.motivo && ` Motivo: ${c.motivo}`}</p>}
                {c.fase !== 'programada' && <><p><button type="button" className="enlace" onClick={() => ir({ t: 'resultados', id: c.id })}>
                  {c.fase === 'abierta' ? 'Ver resultados parciales' : 'Ver resultados'}
                </button></p>
                <p><button type="button" className="enlace" onClick={() => ir({ t: 'buscar', id: c.id })}>Verificar un comprobante</button></p></>}
              </article>
            ))}
            {consultas?.length === 0 && <p>No hay consultas por ahora.</p>}
            <p className="ayuda">Las consultas son informativas. No son una elección oficial.</p>
            <p><a className="enlace" href="#admin">Administrar consultas</a></p>
          </Pantalla>
        )
      case 'ingreso':
        return <Ingreso salir={inicio} listo={async () => {
          setEmail((await api.sesion()).email)
          try {
            await participar(vista.id)
          } catch (e) {
            // Ya hay sesión: el motivo (por ejemplo, la edad) se muestra en el inicio.
            inicio()
            void ejecutar(() => Promise.reject(e))
          }
        }} />
      case 'votar': {
        const { id } = vista.consulta.config
        return <Votar consulta={vista.consulta} salir={inicio} sinSesion={() => ir({ t: 'ingreso', id })}
          listo={(codigo, yaHabiaVotado) => ir({ t: 'comprobante', id, codigo, yaHabiaVotado })} />
      }
      case 'comprobante':
        return (
          <Pantalla titulo={vista.yaHabiaVotado ? 'Ya votaste en esta consulta' : 'Tu voto quedó registrado'}>
            <p>Este es tu comprobante. Sirve para verificar que tu voto está incluido.</p>
            <p className="comprobante" data-testid="comprobante">{vista.codigo}</p>
            <Copiar texto={vista.codigo} />
            <p>No muestra qué elegiste, para que nadie pueda pedirte una prueba de tu voto.</p>
            <p>Va a aparecer en la lista pública cuando se completen los bloques de votos. Publicar de a muchos protege tu identidad.</p>
            <Boton ocupado={ocupado} onClick={salir}>Terminar y cerrar sesión</Boton>
            <p><button type="button" className="enlace" onClick={inicio}>Volver al inicio</button></p>
          </Pantalla>
        )
      case 'buscar':
        return <Buscar id={vista.id} volver={inicio} />
      case 'resultados':
        return <Resultados id={vista.id} volver={inicio} />
      case 'panel':
        return PanelDemo && <Suspense fallback={<main><p>Cargando…</p></main>}><PanelDemo volver={inicio} verResultados={(id) => ir({ t: 'resultados', id })} /></Suspense>
    }
  }

  return (
    <>
      <Simulacion>
        {PanelDemo && vista.t !== 'panel' && <button type="button" onClick={() => ir({ t: 'panel' })}>Panel de la demo</button>}
      </Simulacion>
      <header>
        <span className="marca">AppVotar</span>
        {email && <button type="button" onClick={salir}>Cerrar sesión</button>}
      </header>
      {contenido()}
    </>
  )
}

function Copiar({ texto }: { texto: string }) {
  const [copiado, setCopiado] = useState('')
  return (
    <p>
      <button type="button" className="secundario" onClick={() =>
        navigator.clipboard.writeText(texto).then(() => setCopiado('Copiado'), () => setCopiado('No se pudo copiar. Anotalo o sacá una captura.'))}>
        Copiar comprobante
      </button>{' '}
      <span role="status">{copiado}</span>
    </p>
  )
}

function Buscar({ id, volver }: { id: string; volver: () => void }) {
  const { ocupado, error, ejecutar } = useAccion()
  const [resultado, setResultado] = useState<{ esta: boolean; publicados: number }>()
  return (
    <Pantalla titulo="Verificá un comprobante" volver={volver}>
      <p>Buscamos el código en este dispositivo, sin enviarlo.</p>
      <form onSubmit={alEnviar(({ codigo }) => ejecutar(async () => {
        setResultado(undefined)
        const limpio = (s: string) => s.toUpperCase().replace(/[^0-9A-F]/g, '')
        const { comprobantes } = await api.comprobantes(id)
        setResultado({ esta: comprobantes.some((c) => limpio(c) === limpio(codigo!)), publicados: comprobantes.length })
      }))}>
        <Campo nombre="codigo" etiqueta="Código del comprobante" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
        <Error_>{error}</Error_>
        <Boton ocupado={ocupado}>Buscar</Boton>
      </form>
      <div role="status">
        {resultado && (resultado.esta
          ? <p className="bien"><strong>El voto está incluido</strong> en la lista pública.</p>
          : <p className="aviso"><strong>Todavía no figura.</strong> Hay {resultado.publicados} comprobantes publicados. Si votaste hace poco, puede faltar que se complete el bloque. Si no, revisá que el código esté bien escrito.</p>)}
      </div>
    </Pantalla>
  )
}
