import { EN_BLANCO, type Consulta, type VotoFirmado } from '@appvotar/cripto'
import { useEffect, useRef, useState } from 'react'
import { api, ErrorApi, SinConexion } from './api.ts'
import { usoDeDatos } from './textos.ts'
import { alEnviar, Boton, Error_, Pantalla, useAccion } from './ui.tsx'

type Props = { consulta: Consulta; listo: (comprobante: string, yaHabiaVotado: boolean) => void; salir: () => void; sinSesion: () => void }

/** Orden al azar para no favorecer a la primera opción. El voto en blanco queda al final. */
function mezclar(opciones: readonly string[]): string[] {
  const r = opciones.filter((o) => o !== EN_BLANCO)
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[r[i], r[j]] = [r[j]!, r[i]!]
  }
  return [...r, EN_BLANCO]
}

type Cifrado = { firmado: VotoFirmado; codigo: string }

async function armar(consulta: Consulta, elecciones: Record<string, string>, previo: Cifrado | null) {
  if (previo) {
    const { seudonimo, permiso } = await api.permiso(consulta.config.id)
    if (previo.firmado.voto.id === seudonimo) return { permiso, cifrado: previo }
  }
  const { cifrar } = await import('./cifrado.ts').catch(() => {
    throw new Error('Se cortó la conexión antes de enviar tu voto. Probá de nuevo.')
  })
  return cifrar(consulta, elecciones, (clave) => api.permiso(consulta.config.id, clave))
}

/** Un permiso dura 10 minutos. Pasados 5 se pide otro. */
const VIGENCIA_ADELANTO = 5 * 60_000

export function Votar({ consulta, listo, salir, sinSesion }: Props) {
  const { preguntas } = consulta.config
  const [n, setN] = useState(0)
  const [elecciones, setElecciones] = useState<Record<string, string>>({})
  const [duda, setDuda] = useState(false)
  const { ocupado, error, ejecutar } = useAccion()
  // Una vez enviado, el voto cifrado se conserva: reintentar manda exactamente el mismo.
  const cifrado = useRef<Cifrado>(null)
  const adelanto = useRef<{ desde: number; armado: ReturnType<typeof armar> }>(null)
  useEffect(() => {
    // Si falla, se intenta otra vez al votar y ahí se avisa.
    void import('./cifrado.ts').then((m) => m.preparar(consulta)).catch(() => {})
  }, [consulta])
  const pregunta = preguntas[n]
  const revisando = !pregunta
  // Se cifra mientras la persona revisa. No sale de este dispositivo hasta que toca "Votar", y si vuelve atrás se descarta.
  useEffect(() => {
    if (!revisando) return
    const armado = armar(consulta, elecciones, null)
    armado.catch(() => {}) // Si falla, se hace al votar y ahí se avisa.
    adelanto.current = { desde: Date.now(), armado }
    return () => void (adelanto.current = null)
  }, [revisando])
  const [orden] = useState(() => Object.fromEntries(preguntas.map((p) => [p.id, consulta.config.ordenAleatorio ? mezclar(p.opciones) : p.opciones])))

  const enviar = () => ejecutar(async () => {
    try {
      // Lo adelantado sirve para un solo intento. Los reintentos piden un permiso nuevo y mandan el mismo voto.
      const previo = adelanto.current
      adelanto.current = null
      const listoYa = previo && Date.now() - previo.desde < VIGENCIA_ADELANTO ? await previo.armado.catch(() => null) : null
      const { permiso, cifrado: propioVoto } = listoYa ?? await armar(consulta, elecciones, cifrado.current)
      cifrado.current = propioVoto
      const r = await api.votar(permiso, propioVoto.firmado)
      // El código se calcula acá. Si el servidor respondiera otro, no guardó este voto.
      const propio = propioVoto.codigo
      if (r.comprobante !== propio) throw new Error(`El servidor no confirmó tu voto. Anotá este código y avisá a quien organiza: ${propio}`)
      listo(propio, false)
    } catch (e) {
      if (e instanceof ErrorApi && e.codigo === 'sin-sesion') return sinSesion()
      if (e instanceof ErrorApi && e.codigo === 'ya-voto') {
        const { permiso } = await api.permiso(consulta.config.id)
        const previo = (await api.estado(permiso)).comprobante
        if (previo) return listo(previo, true)
      }
      setDuda(e instanceof SinConexion && cifrado.current !== null)
      throw e instanceof SinConexion && cifrado.current
        ? new Error('Se cortó la conexión y no sabemos si tu voto llegó. Tocá "Reintentar": aunque haya llegado, se cuenta una sola vez.')
        : e
    }
  })

  if (pregunta)
    return (
      <Pantalla key={pregunta.id} titulo={pregunta.texto} volver={() => (n ? setN(n - 1) : salir())}
        {...(preguntas.length > 1 && { paso: `Pregunta ${n + 1} de ${preguntas.length}` })}>
        <form onSubmit={alEnviar(() => setN(n + 1))}>
          <fieldset>
            <legend>Elegí una opción</legend>
            {orden[pregunta.id]!.map((o) => (
              <label key={o} className="opcion">
                <input type="radio" name="opcion" required value={o} checked={elecciones[pregunta.id] === o}
                  onChange={() => setElecciones({ ...elecciones, [pregunta.id]: o })} />
                <span>{o}</span>
              </label>
            ))}
          </fieldset>
          <Boton>Continuar</Boton>
        </form>
      </Pantalla>
    )

  return (
    // Después de un envío incierto no se puede volver a cambiar la elección.
    <Pantalla titulo="Revisá tu voto" volver={duda || ocupado ? undefined : () => { cifrado.current = null; setN(preguntas.length - 1) }}>
      <dl>
        {preguntas.map((p) => <div key={p.id}><dt>{p.texto}</dt><dd>{elecciones[p.id]}</dd></div>)}
      </dl>
      <p><strong>Una vez que votes, no vas a poder cambiarlo.</strong> Tu voto se cifra en este dispositivo antes de salir.</p>
      {consulta.config.desagregacion.dimensiones.length > 0 && <p>{usoDeDatos(consulta.config.desagregacion)} Nunca se publica qué votaste vos.</p>}
      <Error_>{error}</Error_>
      <Boton ocupado={ocupado} espera="Cifrando y enviando…" onClick={enviar}>{duda ? 'Reintentar' : 'Votar'}</Boton>
    </Pantalla>
  )
}
