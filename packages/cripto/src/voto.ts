import { verifyDisjunctiveProof } from 'threshold-elgamal/proofs'
import {
  contexto, dePrueba, escalarAleatorio, GRUPO, huella, sumarCifrados,
  type Cifrado, type Prueba,
} from './base.ts'
import type { Consulta } from './consulta.ts'
import { conMotor } from './motor.ts'
import { cifrar, probar } from './probar.ts'

export type RespuestaCifrada = {
  readonly pregunta: string
  /** Un cifrado de 0 o 1 por opción, incluido el voto en blanco. */
  readonly opciones: readonly { readonly cifrado: Cifrado; readonly prueba: readonly Prueba[] }[]
  /** Prueba de que hay exactamente un 1 en total. */
  readonly pruebaSuma: Prueba
}

/** Lo único que sale del dispositivo. No contiene la opción elegida. */
export type Voto = {
  readonly id: string
  readonly consulta: string
  readonly respuestas: readonly RespuestaCifrada[]
}

const CERO_O_UNO = [0n, 1n]
const UNO = [1n]

const ctx = (c: Consulta, idVoto: string, pregunta: string, opcion?: number) =>
  contexto(c.huella, idVoto, `voto/${opcion === undefined ? 'suma' : 'opcion'}/${pregunta}`,
    opcion === undefined ? {} : { optionIndex: opcion + 1 })

/**
 * Cifra las respuestas en el dispositivo. `elecciones` va de id de pregunta a texto de opción.
 * `idVoto` es un seudónimo aleatorio que asigna el servidor, único por persona y consulta.
 */
export async function cifrarVoto(
  consulta: Consulta,
  idVoto: string,
  elecciones: Readonly<Record<string, string>>,
): Promise<Voto> {
  const { clavePublica, huella } = consulta
  if (!idVoto.trim()) throw new Error('Falta el id del voto')
  const respuestas = consulta.config.preguntas.map((p): RespuestaCifrada => {
    const elegida = p.opciones.findIndex((o) => o === elecciones[p.id])
    if (elegida < 0) throw new Error(`Falta una respuesta válida para la pregunta ${p.id}`)
    const lugar = { huella, idVoto, pregunta: p.id }
    let azarTotal = 0n
    const opciones = p.opciones.map((_, opcion) => {
      const mensaje = opcion === elegida ? 1n : 0n
      const azar = escalarAleatorio()
      azarTotal = (azarTotal + azar) % GRUPO.q
      const cifrado = cifrar(clavePublica, mensaje, azar)
      return { cifrado, prueba: probar(clavePublica, mensaje, azar, cifrado, CERO_O_UNO, { ...lugar, opcion }) }
    })
    // La suma cifrada es un cifrado de 1 con la suma de los azares.
    const suma = cifrar(clavePublica, 1n, azarTotal)
    return { pregunta: p.id, opciones, pruebaSuma: probar(clavePublica, 1n, azarTotal, suma, UNO, lugar)[0]! }
  })
  return { id: idVoto, consulta: huella, respuestas }
}

/** Comprueba que el voto sea válido sin conocer su contenido. */
export const verificarVoto = (consulta: Consulta, voto: Voto): Promise<boolean> =>
  conMotor(async (m) => (await m.verificar(consulta, [voto])) !== null, () => verificarVotoLento(consulta, voto))

/** Versión de referencia, con la biblioteca. La rápida tiene que responder siempre lo mismo. */
export async function verificarVotoLento(consulta: Consulta, voto: Voto): Promise<boolean> {
  try {
    const { preguntas } = consulta.config
    if (!voto.id || voto.consulta !== consulta.huella || voto.respuestas.length !== preguntas.length) return false
    for (const [n, p] of preguntas.entries()) {
      const r = voto.respuestas[n]!
      if (r.pregunta !== p.id || r.opciones.length !== p.opciones.length) return false
      for (const [i, { cifrado, prueba }] of r.opciones.entries()) {
        const ok = await verifyDisjunctiveProof(
          { branches: prueba.map(dePrueba) }, cifrado, consulta.clavePublica, CERO_O_UNO, GRUPO,
          ctx(consulta, voto.id, p.id, i))
        if (!ok) return false
      }
      const ok = await verifyDisjunctiveProof(
        { branches: [dePrueba(r.pruebaSuma)] }, sumarCifrados(r.opciones.map((o) => o.cifrado)),
        consulta.clavePublica, UNO, GRUPO, ctx(consulta, voto.id, p.id))
      if (!ok) return false
    }
    return true
  } catch {
    return false // Datos mal formados: se rechaza igual que una prueba falsa.
  }
}

/** Código de comprobante. Identifica al voto cifrado, no a la opción. */
export const comprobante = (voto: Voto): string => comprobanteDe(huella(voto))
export const comprobanteDe = (huellaDelVoto: string): string =>
  huellaDelVoto.slice(0, 24).toUpperCase().match(/.{4}/g)!.join('-')
