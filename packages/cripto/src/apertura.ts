import { combineDecryptionShares, createDecryptionShare, type DecryptionShare } from 'threshold-elgamal/threshold'
import { createDLEQProof, verifyDLEQProof } from 'threshold-elgamal/proofs'
import {
  aPrueba, contexto, dePrueba, GRUPO, huella, sumarCifrados, type Cifrado, type Lecturas, type Prueba,
} from './base.ts'
import { claveDeVerificacion, combinarPartes, type ParteSecreta } from './claves.ts'
import { verificarConsulta, type Consulta } from './consulta.ts'
import { revisarPlan, type Tabla } from './plan.ts'
import { conMotor } from './motor.ts'
import { verificarVotoLento, type Voto } from './voto.ts'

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
  revisarCantidad(consulta, votos)
  const sumas = await conMotor((m) => m.verificar(consulta, votos), async () => {
    for (const v of votos) {
      if (!(await verificarVotoLento(consulta, v))) return null
      await new Promise((sigue) => setTimeout(sigue)) // Deja respirar a la pantalla o al servidor.
    }
    return sumarLento(votos.map(cifradosDe))
  })
  if (!sumas) throw new Error('Hay un voto inválido')
  return { id: idApertura(votos), cantidad: votos.length, sumas }
}

function revisarCantidad(consulta: Consulta, votos: readonly Voto[]): void {
  if (votos.length < consulta.config.tamanioBloque) throw new Error('No se alcanza el mínimo de votos')
  if (new Set(votos.map((v) => v.id)).size !== votos.length) throw new Error('Hay votos repetidos')
}

const cifradosDe = (v: Voto): Cifrado[] => v.respuestas.flatMap((r) => r.opciones.map((o) => o.cifrado))
const sumarLento = (filas: readonly (readonly Cifrado[])[], lecturas?: Lecturas): Cifrado[] =>
  filas[0]!.map((_, i) => sumarCifrados(filas.map((f) => f[i]!), lecturas))

/** Suma votos que ya fueron verificados. Quien no los verificó debe usar `combinarApertura`. */
export async function sumarVotos(consulta: Consulta, votos: readonly Voto[]): Promise<Conjunto> {
  revisarCantidad(consulta, votos)
  const filas = votos.map(cifradosDe)
  const sumas = await conMotor(async (m) => (await m.sumar(filas, [filas.map((_, i) => i)]))[0]!, () => sumarLento(filas))
  return { id: idApertura(votos), cantidad: votos.length, sumas }
}

/** Una suma por cada grupo de cada tabla, en orden. No revisa si el plan es seguro. */
export async function sumarTablas(consulta: Consulta, votos: readonly Voto[], tablas: readonly Tabla[]): Promise<Conjunto[]> {
  const lugar = new Map(votos.map((v, i) => [v.id, i]))
  const grupos = tablas.flatMap((t) => t.grupos).map((g) => {
    if (g.votos.length < consulta.config.desagregacion.minimo) throw new Error('No se alcanza el mínimo de votos')
    if (new Set(g.votos).size !== g.votos.length) throw new Error('Hay votos repetidos')
    return g.votos.map((id) => {
      const i = lugar.get(id)
      if (i === undefined) throw new Error('Una tabla menciona un voto que no existe')
      return i
    })
  })
  const filas = votos.map(cifradosDe)
  const sumas = await conMotor((m) => m.sumar(filas, grupos), async () => {
    const lecturas: Lecturas = new Map()
    const r: Cifrado[][] = []
    for (const g of grupos) {
      r.push(sumarLento(g.map((i) => filas[i]!), lecturas))
      await new Promise((sigue) => setTimeout(sigue))
    }
    return r
  })
  const huellas = votos.map(huella)
  return grupos.map((g, n) => ({ id: huella(g.map((i) => huellas[i]!).sort()), cantidad: g.length, sumas: sumas[n]! }))
}

/** Clave con la que la memoria del custodio recuerda el único plan de tablas que aceptó. */
const PLAN = '*plan*'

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

    return this.#parte(conjunto)
  }

  /**
   * Abre todas las tablas por grupo, de una sola vez. `bloques` son todos los votos de la consulta.
   * Acepta un único plan para siempre: otro distinto, aunque sea seguro solo, podría restarse con este.
   */
  async abrirTablas(pedido: { bloques: readonly (readonly Voto[])[]; tablas: readonly Tabla[] }, segundos?: number): Promise<ParteApertura[]> {
    const { bloques, tablas } = structuredClone(pedido)
    const ids = bloques.map(idApertura)
    const plan = huella({ bloques: [...ids].sort(), tablas })
    if ((this.#abiertos.get(PLAN) ?? plan) !== plan) throw new Error('Ya se aceptó otro plan de tablas')
    // Los bloques que este custodio abrió tienen que estar, y ser exactamente los mismos.
    const lugar = new Map(bloques.flatMap((b, i) => b.map((v) => [v.id, ids[i]!] as const)))
    for (const [voto, apertura] of this.#abiertos)
      if (voto !== PLAN && lugar.get(voto) !== apertura) throw new Error('El plan no coincide con los bloques que ya se abrieron')

    // Se reserva antes de cualquier espera. Desde ahora solo se pueden abrir estos mismos bloques.
    const nuevos = bloques.map((b, i) => ({ id: ids[i]!, votos: b.filter((v) => !this.#abiertos.has(v.id)) })).filter((b) => b.votos.length)
    const planNuevo = !this.#abiertos.has(PLAN)
    for (const b of nuevos) for (const v of b.votos) this.#abiertos.set(v.id, b.id)
    this.#abiertos.set(PLAN, plan)
    let conjuntos: Conjunto[]
    try {
      await revisarPlan(this.#consulta.config, bloques.map((b) => b.map((v) => v.id)), tablas, segundos)
      for (const b of nuevos) await verificarYSumar(this.#consulta, b.votos)
      conjuntos = await sumarTablas(this.#consulta, bloques.flat(), tablas)
      for (const b of nuevos) await this.#memoria.anotar(b.votos.map((v) => v.id), b.id)
      if (planNuevo) await this.#memoria.anotar([PLAN], plan)
    } catch (error) {
      for (const b of nuevos) for (const v of b.votos) this.#abiertos.delete(v.id)
      if (planNuevo) this.#abiertos.delete(PLAN)
      throw error
    }
    return Promise.all(conjuntos.map((c) => this.#parte(c)))
  }

  async #parte(conjunto: Conjunto): Promise<ParteApertura> {
    const { id } = conjunto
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

/** Lo que se publica de un bloque abierto: huella completa de cada voto, suma cifrada y partes de los custodios. */
export type PruebaDeBloque = { readonly votos: readonly string[]; readonly sumas: readonly Cifrado[]; readonly partes: readonly ParteApertura[] }

/**
 * Para el público: comprueba que los custodios abrieron exactamente estos votos y recalcula el total.
 * No necesita los votos cifrados. Que la suma salga de esos votos lo garantiza la herramienta de cada custodio.
 */
export async function verificarBloque(consulta: Consulta, { votos, sumas, partes }: PruebaDeBloque): Promise<Resultado> {
  await verificarConsulta(consulta)
  if (votos.length < consulta.config.tamanioBloque || new Set(votos).size !== votos.length) throw new Error('El bloque no es válido')
  return combinarPartesDeApertura(consulta, { id: huella([...votos].sort()), cantidad: votos.length, sumas }, partes)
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
    return await conMotor((m) => m.verificarParte(consulta, conjunto, p, publicKey), async () => {
      const correctas = await Promise.all(
        p.valores.map(({ parte, prueba }, i) =>
          parte.index === p.custodio && verifyDLEQProof(
            dePrueba(prueba), { publicKey, ciphertext: conjunto.sumas[i]!, decryptionShare: parte.value }, GRUPO,
            ctx(consulta, conjunto.id, p.custodio, i))))
      return correctas.every(Boolean)
    })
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
  const correctas = await Promise.all(partes.map((p) => verificarParte(consulta, conjunto, p)))
  for (const [i, p] of partes.entries())
    if (!correctas[i]) throw new Error(`El custodio ${p.custodio} entregó una parte inválida`)

  const abiertos = await conMotor((m) => m.combinar(conjunto, partes), () =>
    sumas.map((s, i) => Number(combineDecryptionShares(s, partes.map((x) => x.valores[i]!.parte), BigInt(cantidad)))))
  const resultado: Resultado = {}
  let i = 0
  for (const p of preguntas) {
    const totales = p.opciones.map((opcion) => [opcion, abiertos[i++]!] as const)
    if (totales.reduce((s, [, n]) => s + n, 0) !== cantidad) throw new Error('Los totales no cierran')
    resultado[p.id] = Object.fromEntries(totales)
  }
  return resultado
}
