import type { Consulta } from '@appvotar/cripto'
import { lazy, Suspense, useEffect, useState } from 'react'
import { api, ENSAYO, ErrorApi, invitacion, VERSION, type Comprobantes, type Resumen } from './api.ts'
import type { Situacion } from './comprobar.ts'
import { Icono, Marca } from './Icono.tsx'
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

const ESTADO: Record<Resumen['fase'], string> = {
  programada: 'Próximamente', abierta: 'Abierta', cerrando: 'Cerrada', cerrada: 'Cerrada', cancelada: 'Cancelada',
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
    // En un celular compartido puede haber quedado abierta la sesión de otra invitación.
    const ficha = ENSAYO && sesion.activa && invitacion.leer()
    if (ficha && (await api.invitacion(ficha)).email !== sesion.email) {
      await api.salir()
      return setEmail(undefined)
    }
    setEmail(sesion.email)
  })
  useEffect(() => void cargar(), [])

  /** Con sesión: muestra el comprobante si ya votó, o la boleta si todavía no. */
  const participar = async (id: string) => {
    try {
      const [{ comprobante }, { consulta }] = await Promise.all([api.permiso(id).then(({ permiso }) => api.estado(permiso)), api.consulta(id)])
      if (comprobante) return ir({ t: 'comprobante', id, codigo: comprobante, yaHabiaVotado: true })
      ir({ t: 'votar', consulta })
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
          <Pantalla titulo="Tu opinión cuenta, y es secreta" clase="inicio">
            <p className="bajada">Validás tu identidad una vez, votás desde el celular y tu elección se guarda cifrada.</p>
            {ENSAYO && (invitacion.leer()
              ? <p className="aviso">Este es un ensayo. Vas a votar como una persona inventada, así que no hace falta ningún dato tuyo.{email && ` Entraste como ${email}.`}</p>
              : <p className="aviso">Este es un ensayo con invitación. Para participar, abrí el enlace que te enviaron.</p>)}
            <Error_>{error}</Error_>
            {!consultas && (error ? <Boton onClick={cargar}>Reintentar</Boton> : <p>Cargando…</p>)}
            {consultas?.map((c) => (
              <article key={c.id}>
                <span className={`etiqueta ${c.fase}`}>{ESTADO[c.fase]}</span>
                <h2>{c.titulo}</h2>
                <p>{c.descripcion}</p>
                <ul className="meta">
                  <li><Icono de="edificio" /><span>Organiza: {c.organizador}</span></li>
                  <li><Icono de="persona" /><span>{paraQuien(c.requisitos)}</span></li>
                  <li><Icono de="reloj" /><span>{c.fase === 'programada' ? `Abre: ${fecha(c.abre)}` : `Cierra: ${fecha(c.cierra)}`}</span></li>
                  {c.desagregacion.dimensiones.length > 0 && <li><Icono de="barras" /><span>{usoDeDatos(c.desagregacion)}</span></li>}
                </ul>
                {c.fase === 'abierta'
                  ? <Boton ocupado={ocupado} onClick={() => ejecutar(() => participar(c.id))}>Participar</Boton>
                  : <p><strong>{SITUACION[c.fase]}</strong>{c.motivo && ` Motivo: ${c.motivo}`}</p>}
                {c.fase !== 'programada' && <div className="acciones">
                  <button type="button" className="enlace" onClick={() => ir({ t: 'resultados', id: c.id })}>
                    {c.fase === 'abierta' ? 'Ver resultados parciales' : 'Ver resultados'}
                  </button>
                  <button type="button" className="enlace" onClick={() => ir({ t: 'buscar', id: c.id })}>Verificar un comprobante</button>
                </div>}
              </article>
            ))}
            {consultas?.length === 0 && <p className="bajada">No hay consultas por ahora.</p>}
            <ul className="garantias">
              <li><Icono de="candado" /><h2>Tu voto sale cifrado</h2><p>Se cifra en tu dispositivo, antes de enviarse.</p></li>
              <li><Icono de="custodios" /><h2>Solo se abren totales</h2><p>Hacen falta varios custodios independientes, y siempre de a 50 votos o más.</p></li>
              <li><Icono de="comprobante" /><h2>Podés comprobarlo</h2><p>Con tu comprobante verificás que tu voto está incluido, sin mostrar qué elegiste.</p></li>
            </ul>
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
            <div className="logro"><Icono de="bien" /></div>
            <p>Este es tu comprobante. Sirve para verificar que tu voto está incluido.</p>
            <p className="comprobante" data-testid="comprobante">{vista.codigo}</p>
            <Copiar texto={vista.codigo} />
            <p>No muestra qué elegiste, para que nadie pueda pedirte una prueba de tu voto.</p>
            <p>Los votos se cuentan de a 50 o más, para proteger tu identidad. Puede pasar un tiempo hasta que figure en la lista pública.</p>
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
        <Marca />
        {email && <button type="button" onClick={salir}>Cerrar sesión</button>}
      </header>
      {contenido()}
      <footer>
        <p>Las consultas son informativas y no vinculantes. AppVotar no es una elección oficial ni un sitio del Estado.</p>
        {VERSION && <p>Versión de la página: <span className="cortar">{VERSION}</span>. Los custodios comprueban que sea la publicada.</p>}
        {vista.t === 'inicio' && <p><a className="enlace" href="#admin">Administrar consultas</a></p>}
      </footer>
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
  const [resultado, setResultado] = useState<{ s: Situacion; c: Comprobantes }>()
  return (
    <Pantalla titulo="Verificá un comprobante" volver={volver}>
      <p>Buscamos el código en este dispositivo, sin enviarlo.</p>
      <form onSubmit={alEnviar(({ codigo }) => ejecutar(async () => {
        setResultado(undefined)
        const c = await api.comprobantes(id)
        setResultado({ s: await (await import('./comprobar.ts')).buscarComprobante(c, codigo!), c })
      }))}>
        <Campo nombre="codigo" etiqueta="Código del comprobante" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
        <Error_>{error}</Error_>
        <Boton ocupado={ocupado}>Buscar</Boton>
      </form>
      <div role="status">
        {resultado && <Hallazgo {...resultado} />}
      </div>
    </Pantalla>
  )
}

function Hallazgo({ s, c }: { s: Situacion; c: Comprobantes }) {
  const abierta = c.fase === 'abierta'
  const { tamanioBloque } = c.consulta.config
  switch (s.t) {
    case 'comprobado':
      return <p className="bien"><strong>El voto está contado.</strong> Lo revisaron y sumaron estos custodios: {s.custodios.join(', ')}. Este dispositivo comprobó sus pruebas.</p>
    case 'contado':
      return <p className="bien"><strong>El voto figura como contado.</strong> La prueba de su bloque no se publica, porque ayudaría a deducir votos.</p>
    case 'registrado':
      return !abierta && c.fase !== 'cerrando' && c.pruebas.length + c.contados.length === 0 && c.pendientes.length < tamanioBloque
        ? <p className="bien"><strong>El voto está registrado.</strong> La consulta terminó con menos de {tamanioBloque} votos y por eso no se publican resultados.</p>
        : <p className="bien"><strong>El voto está registrado.</strong> Falta que los custodios abran su bloque.</p>
    case 'no-figura':
      return abierta
        ? <p className="aviso"><strong>Todavía no figura.</strong> Es normal si votaste hace poco. La lista empieza a los {tamanioBloque * 2} votos y crece de a {tamanioBloque}. Tu voto ya está registrado si recibiste el comprobante.</p>
        : <p className="aviso"><strong>No figura.</strong> Revisá que el código esté bien escrito. Si está bien, avisá a quien organiza y a los custodios.</p>
  }
}
