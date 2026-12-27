// Generación distribuida de claves (Pedersen/Feldman con prueba de conocimiento):
// la clave privada completa nunca existe en ningún lugar.
import { deriveJointPublicKey, deriveTranscriptVerificationKey } from 'threshold-elgamal/dkg'
import { createSchnorrProof, verifySchnorrProof } from 'threshold-elgamal/proofs'
import type { EncodedPoint } from 'threshold-elgamal/core'
import { generateFeldmanCommitments, verifyFeldmanShare } from 'threshold-elgamal/vss'
import { aPrueba, contexto, dePrueba, escalarAleatorio, GRUPO, huella, type Prueba } from './base.ts'
import { validarUmbral } from './consulta.ts'
import { esClavePublica, nuevaClaveDeFirma } from './firmas.ts'

/** Lo que cada custodio publica al generar su parte. */
export type AporteClave = {
  readonly custodio: number
  /** Clave pública con la que firma qué votos aceptó. */
  readonly firma: string
  readonly compromisos: readonly EncodedPoint[]
  readonly pruebas: readonly Prueba[]
}

/** Mensaje secreto de un custodio a otro. En producción viaja cifrado y firmado. */
export type ParteSecreta = { readonly de: number; readonly para: number; readonly valor: bigint }

const ctx = (idConsulta: string, custodio: number, firma: string, i: number) =>
  contexto(huella({ idConsulta, firma }), idConsulta, 'aporte-de-clave', {
    participantIndex: custodio,
    coefficientIndex: i + 1,
  })

export async function generarAporte(
  idConsulta: string,
  custodio: number,
  custodios: number,
  umbral: number,
): Promise<{ aporte: AporteClave; partes: ParteSecreta[]; claveFirma: string }> {
  validarUmbral(custodios, umbral)
  const { publica: firma, privada: claveFirma } = nuevaClaveDeFirma()
  const polinomio = Array.from({ length: umbral }, escalarAleatorio)
  const { commitments } = generateFeldmanCommitments(polinomio, GRUPO)
  const pruebas = await Promise.all(
    polinomio.map(async (a, i) =>
      aPrueba(await createSchnorrProof(a, commitments[i]!, GRUPO, ctx(idConsulta, custodio, firma, i))),
    ),
  )
  const partes = Array.from({ length: custodios }, (_, j) => {
    const x = BigInt(j + 1)
    const valor = polinomio.reduceRight((acc, a) => (acc * x + a) % GRUPO.q, 0n)
    return { de: custodio, para: j + 1, valor }
  })
  return { aporte: { custodio, firma, compromisos: commitments, pruebas }, partes, claveFirma }
}

/** Comprueba que quien publicó el aporte conozca los secretos que hay detrás. */
export async function verificarAporte(idConsulta: string, umbral: number, a: AporteClave): Promise<boolean> {
  if (!esClavePublica(a.firma) || a.compromisos.length !== umbral || a.pruebas.length !== umbral) return false
  try {
    for (const [i, punto] of a.compromisos.entries())
      if (!(await verifySchnorrProof(dePrueba(a.pruebas[i]!), punto, GRUPO, ctx(idConsulta, a.custodio, a.firma, i)))) return false
    return true
  } catch {
    return false
  }
}

export async function claveConjunta(
  idConsulta: string,
  custodios: number,
  umbral: number,
  aportes: readonly AporteClave[],
): Promise<string> {
  validarUmbral(custodios, umbral)
  if (aportes.length !== custodios || aportes.some((a, i) => a.custodio !== i + 1))
    throw new Error('Tiene que haber un aporte de cada custodio, en orden')
  if (new Set(aportes.map((a) => a.firma)).size !== custodios) throw new Error('Dos custodios usan la misma clave de firma')
  for (const a of aportes)
    if (!(await verificarAporte(idConsulta, umbral, a))) throw new Error(`Aporte inválido del custodio ${a.custodio}`)
  return deriveJointPublicKey(paraBiblioteca(aportes), GRUPO)
}

/** Verifica las partes recibidas y las combina en la parte de clave del custodio. */
export function combinarPartes(
  custodio: number,
  aportes: readonly AporteClave[],
  partes: readonly ParteSecreta[],
): bigint {
  if (partes.length !== aportes.length) throw new Error('Faltan partes de clave')
  return aportes.reduce((suma, aporte) => {
    const parte = partes.find((p) => p.de === aporte.custodio && p.para === custodio)
    const share = parte && { index: custodio, value: parte.valor }
    if (!share || !verifyFeldmanShare(share, { commitments: aporte.compromisos }, GRUPO))
      throw new Error(`La parte enviada por el custodio ${aporte.custodio} es inválida`)
    return (suma + share.value) % GRUPO.q
  }, 0n)
}

/** Clave con la que cualquiera comprueba el trabajo de un custodio. */
export const claveDeVerificacion = (aportes: readonly AporteClave[], custodio: number): string =>
  recordar(`${custodio} ${aportes.map((a) => `${a.custodio}:${a.compromisos.join()}`).join(' ')}`, () =>
    deriveTranscriptVerificationKey(paraBiblioteca(aportes), custodio, GRUPO))

/** Se piden una y otra vez las mismas. La llave es el contenido completo: si algo cambia, se calcula de nuevo. */
const recordadas = new Map<string, string>()
function recordar(llave: string, calcular: () => string): string {
  let r = recordadas.get(llave)
  if (r === undefined) {
    if (recordadas.size >= 100) recordadas.clear()
    recordadas.set(llave, (r = calcular()))
  }
  return r
}

const paraBiblioteca = (aportes: readonly AporteClave[]) =>
  aportes.map((a) => ({ dealerIndex: a.custodio, commitments: a.compromisos }))
