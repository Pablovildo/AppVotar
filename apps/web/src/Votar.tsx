import { cifrarVoto, comprobante, EN_BLANCO, verificarConsulta, type Consulta, type Voto } from '@appvotar/cripto'
import { useRef, useState } from 'react'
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

export function Votar({ consulta, listo, salir, sinSesion }: Props) {
  const { preguntas } = consulta.config
  const [n, setN] = useState(0)
  const [elecciones, setElecciones] = useState<Record<string, string>>({})
  const [duda, setDuda] = useState(false)
  const { ocupado, error, ejecutar } = useAccion()
  // Una vez enviado, el voto cifrado se conserva: reintentar manda exactamente el mismo.
  const cifrado = useRef<Voto>(null)
  const pregunta = preguntas[n]
  const [orden] = useState(() => Object.fromEntries(preguntas.map((p) => [p.id, consulta.config.ordenAleatorio ? mezclar(p.opciones) : p.opciones])))

  const enviar = () => ejecutar(async () => {
    try {
      const { seudonimo, permiso } = await api.permiso(consulta.config.id)
      if (cifrado.current?.id !== seudonimo) {
        await verificarConsulta(consulta)
        cifrado.current = await cifrarVoto(consulta, seudonimo, elecciones)
      }
      const r = await api.votar(permiso, cifrado.current)
      // El código se calcula acá. Si el servidor respondiera otro, no guardó este voto.
      const propio = comprobante(cifrado.current)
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
