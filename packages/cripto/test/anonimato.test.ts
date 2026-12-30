// Pruebas para auditar el secreto del voto. Cada una corresponde a una afirmación de docs/anonimato.md.
import { createDecryptionShare, combineDecryptionShares } from 'threshold-elgamal/threshold'
import { beforeAll, describe, expect, it } from 'vitest'
import { combinarPartes, type Voto } from '../src/index.ts'
import { sumarCifrados } from '../src/base.ts'
import { abrirEntre, contar, eleccion, prepararVotos } from './ayuda.ts'

let t: Awaited<ReturnType<typeof prepararVotos>>
beforeAll(async () => { t = await prepararVotos(50) }, 60_000)

/** Un custodio tramposo: usa su clave sin la herramienta, que se negaría. */
const claveDe = (n: number) => combinarPartes(n, t.consulta.aportes, t.partesPara(n))
const abrirUnVoto = (v: Voto, tramposos: number[]) =>
  v.respuestas[0]!.opciones.map(({ cifrado }) => {
    const partes = tramposos.map((n) => createDecryptionShare(cifrado, { index: n, value: claveDe(n) }))
    try {
      return Number(combineDecryptionShares(cifrado, partes, 1n))
    } catch {
      return null // No sale ni 0 ni 1: la clave no alcanza.
    }
  })
const opcionReal = (i: number) => t.consulta.config.preguntas[0]!.opciones.map((o) => Number(o === eleccion(i).p1))

describe('lo que se protege', () => {
  it('[C1] el mismo voto cifrado muchas veces nunca se repite: comparar no sirve', () => {
    const textos = t.votos.flatMap((v) => v.respuestas.flatMap((r) => r.opciones.flatMap((o) => [o.cifrado.c1, o.cifrado.c2])))
    expect(new Set(textos).size).toBe(textos.length)
  })

  it('[C2] la opción no se nota por la forma ni por el tamaño del voto', () => {
    const forma = (v: Voto) => JSON.stringify(v.respuestas.map((r) => r.opciones.map((o) => [o.cifrado.c1.length, o.cifrado.c2.length, o.prueba.length])))
    expect(new Set(t.votos.map(forma)).size).toBe(1)
  })

  it('[C3] un custodio solo no puede leer ningún voto, ni aunque use su clave sin la herramienta', () => {
    for (const n of [1, 2, 3]) for (const v of t.votos.slice(0, 10)) expect(abrirUnVoto(v, [n])).toEqual([null, null, null])
  })

  it('[C4] la herramienta de un custodio honesto se niega a abrir un voto suelto', async () => {
    const [honesto] = await t.nuevos()
    await expect(honesto!.avalar(t.firmados.slice(0, 1))).rejects.toThrow('mínimo')
    await expect(honesto!.abrir(t.votos.slice(0, 1), [])).rejects.toThrow('no es el que se firmó')
  })

  it('[C5] lo que entregan los custodios para abrir el total no sirve para abrir un voto', async () => {
    const partes = await abrirEntre(await t.nuevos(), t.firmados)
    const total = sumarCifrados(t.votos.map((v) => v.respuestas[0]!.opciones[0]!.cifrado))
    const entregado = partes.map((p) => p.valores[0]!.parte)
    expect(Number(combineDecryptionShares(total, entregado, 50n))).toBe(contar(0, 50).p1.Plaza)
    for (const v of t.votos) expect(() => combineDecryptionShares(v.respuestas[0]!.opciones[0]!.cifrado, entregado, 50n)).toThrow()
  })
})

describe('el límite conocido', () => {
  it('[L1] si se juntan tantos custodios tramposos como pide el umbral, y tienen los votos cifrados, los leen', () => {
    for (const [i, v] of t.votos.slice(0, 5).entries()) expect(abrirUnVoto(v, [1, 3])).toEqual(opcionReal(i))
  })
})
