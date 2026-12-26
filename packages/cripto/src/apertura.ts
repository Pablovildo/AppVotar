import { combineDecryptionShares, createDecryptionShare, type DecryptionShare } from 'threshold-elgamal/threshold'
import { createDLEQProof, verifyDLEQProof } from 'threshold-elgamal/proofs'
import {
  aPrueba, contexto, dePrueba, GRUPO, huella, sumarCifrados, type Cifrado, type Prueba,
} from './base.ts'
import { claveDeVerificacion, combinarPartes, type ParteSecreta } from './claves.ts'
import { verificarConsulta, type Consulta } from './consulta.ts'
import { verificarVoto, type Voto } from './voto.ts'

export type ParteApertura = {
  readonly custodio: number
  readonly apertura: string
  readonly valores: readonly { readonly parte: DecryptionShare; readonly prueba: Prueba }[]
}

/** Totales por pregunta y por opción. */
export type Resultado = Record<string, Record<string, number>>

/** Suma cifrada de un conjunto de votos, lista para abrir. */
export type Conjunto = { readonly id: string; readonly cantidad: number; readonly sumas: readonly Cifrado[] }

/** Lo que un custodio ya contó: id de voto → id de apertura. Debe sobrevivir a un reinicio. */
export interface Memoria {
  leer(): Promise<readonly (readonly [voto: string, apertura: string])[]>
  /** Debe terminar recién cuando quedó escrito de forma durable. */
  anotar(votos: readonly string[], apertura: string): Promise<void>
}

/** Verifica cada voto y los suma. Un solo voto inválido o repetido invalida el pedido. */
async function verificarYSumar(consulta: Consulta, votos: readonly Voto[]): Promise<Conjunto> {
  const conjunto = sumarVotos(consulta, votos)
  for (const v of votos) {
    if (!(await verificarVoto(consulta, v))) throw new Error('Hay un voto inválido')
    await new Promise((sigue) => setTimeout(sigue)) // Deja respirar a la pantalla o al servidor.
  }
  return conjunto
}

/** Suma votos que ya fueron verificados. Quien no los verificó debe usar `combinarApertura`. */
export function sumarVotos(consulta: Consulta, votos: readonly Voto[]): Conjunto {
  if (votos.length < consulta.config.tamanioBloque) throw new Error('No se alcanza el mínimo de votos')
  if (new Set(votos.map((v) => v.id)).size !== votos.length) throw new Error('Hay votos repetidos')
  const sumas = consulta.config.preguntas.flatMap((p, n) =>
    p.opciones.map((_, i) => sumarCifrados(votos.map((v) => v.respuestas[n]!.opciones[i]!.cifrado))),
  )
  return { id: idApertura(votos), cantidad: votos.length, sumas }
}

const idApertura = (votos: readonly Voto[]) => huella(votos.map(huella).sort())

const ctx = (c: Consulta, idApertura: string, custodio: number, i: number) =>
  contexto(c.huella, idApertura, 'apertura', { participantIndex: custodio, optionIndex: i + 1 })

/**
 * Herramienta del custodio. No confía en el servidor: recibe los votos cifrados,
 * los verifica, los suma por su cuenta y se niega a abrir lo que pueda aislar un voto.
 */
export class Custodio {
  // Privado de verdad: no aparece en registros ni en JSON.
  readonly #clave: bigint
  readonly #consulta: Consulta
  readonly #memoria: Memoria
  readonly #abiertos: Map<string, string>

  private constructor(
    readonly numero: number, consulta: Consulta, clave: bigint, memoria: Memoria, abiertos: Map<string, string>,
  ) {
    this.#memoria = memoria
    this.#abiertos = abiertos
    this.#consulta = consulta
    this.#clave = clave
  }

  static async crear(
    numero: number, consulta: Consulta, partes: readonly ParteSecreta[], memoria: Memoria,
  ): Promise<Custodio> {
    const propia = structuredClone(consulta)
    await verificarConsulta(propia)
    return new Custodio(numero, propia, combinarPartes(numero, propia.aportes, partes), memoria, new Map(await memoria.leer()))
  }

  async abrir(pedido: readonly Voto[]): Promise<ParteApertura> {
    const votos = structuredClone(pedido) // Nadie puede cambiar el pedido mientras se verifica.
    const id = idApertura(votos)
    // Se reserva antes de cualquier espera: dos pedidos simultáneos no pueden superponerse.
    // Repetir exactamente el mismo pedido es seguro y permite reintentar.
    if (votos.some((v) => this.#abiertos.has(v.id) && this.#abiertos.get(v.id) !== id))
      throw new Error('Algún voto ya se contó en otra apertura')
    const nuevos = votos.filter((v) => !this.#abiertos.has(v.id))
    for (const v of nuevos) this.#abiertos.set(v.id, id)
    let conjunto: Conjunto
    try {
      conjunto = await verificarYSumar(this.#consulta, votos)
      // Se anota antes de entregar nada: si el equipo se apaga justo después, no se olvida.
      if (nuevos.length) await this.#memoria.anotar(nuevos.map((v) => v.id), id)
    } catch (error) {
      for (const v of nuevos) this.#abiertos.delete(v.id)
      throw error
    }

    const publicKey = claveDeVerificacion(this.#consulta.aportes, this.numero)
    const valores = await Promise.all(
      conjunto.sumas.map(async (ciphertext, i) => {
        const parte = createDecryptionShare(ciphertext, { index: this.numero, value: this.#clave })
        const prueba = await createDLEQProof(
          this.#clave, { publicKey, ciphertext, decryptionShare: parte.value }, GRUPO,
          ctx(this.#consulta, id, this.numero, i))
        return { parte, prueba: aPrueba(prueba) }
      }),
    )
    return { custodio: this.numero, apertura: id, valores }
  }
}

/** Combina las partes de los custodios. Cualquiera puede repetir este cálculo. */
export async function combinarApertura(
  consulta: Consulta,
  votos: readonly Voto[],
  partes: readonly ParteApertura[],
): Promise<Resultado> {
  await verificarConsulta(consulta)
  return combinarPartesDeApertura(consulta, await verificarYSumar(consulta, votos), partes)
}

/** Comprueba que la parte sea del custodio que dice y corresponda exactamente a esta suma. */
export async function verificarParte(consulta: Consulta, conjunto: Conjunto, p: ParteApertura): Promise<boolean> {
  const { custodios } = consulta.config
  if (!Number.isInteger(p.custodio) || p.custodio < 1 || p.custodio > custodios) return false
  if (p.apertura !== conjunto.id || p.valores.length !== conjunto.sumas.length) return false
  try {
    const publicKey = claveDeVerificacion(consulta.aportes, p.custodio)
    const correctas = await Promise.all(
      p.valores.map(({ parte, prueba }, i) =>
        parte.index === p.custodio && verifyDLEQProof(
          dePrueba(prueba), { publicKey, ciphertext: conjunto.sumas[i]!, decryptionShare: parte.value }, GRUPO,
          ctx(consulta, conjunto.id, p.custodio, i))))
    return correctas.every(Boolean)
  } catch {
    return false
  }
}

export async function combinarPartesDeApertura(
  consulta: Consulta,
  conjunto: Conjunto,
  partes: readonly ParteApertura[],
): Promise<Resultado> {
  const { umbral, preguntas } = consulta.config
  const { cantidad, sumas } = conjunto
  if (new Set(partes.map((p) => p.custodio)).size !== partes.length) throw new Error('Hay un custodio repetido')
  if (partes.length < umbral) throw new Error('No hay suficientes custodios')
  for (const p of partes)
    if (!(await verificarParte(consulta, conjunto, p))) throw new Error(`El custodio ${p.custodio} entregó una parte inválida`)

  const resultado: Resultado = {}
  let i = 0
  for (const p of preguntas) {
    const totales = p.opciones.map((opcion) => {
      const parcial = partes.map((x) => x.valores[i]!.parte)
      const total = combineDecryptionShares(sumas[i]!, parcial, BigInt(cantidad))
      i++
      return [opcion, Number(total)] as const
    })
    if (totales.reduce((s, [, n]) => s + n, 0) !== cantidad) throw new Error('Los totales no cierran')
    resultado[p.id] = Object.fromEntries(totales)
  }
  return resultado
}
