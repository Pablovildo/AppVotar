import { describe, expect, it } from 'vitest'
import { Custodio } from '../src/index.ts'
import { config, prepararVotos } from './ayuda.ts'

const { consulta, nuevos, partesPara, votos } = await prepararVotos(51)

describe('el custodio se niega a', () => {
  it('abrir menos votos que el mínimo', async () => {
    const [c] = await nuevos()
    await expect(c!.abrir(votos.slice(0, 1))).rejects.toThrow('mínimo')
    await expect(c!.abrir(votos.slice(0, 49))).rejects.toThrow('mínimo')
  })

  it('completar el mínimo con votos repetidos o inválidos', async () => {
    const [c] = await nuevos()
    await expect(c!.abrir([...votos.slice(0, 49), votos[0]!])).rejects.toThrow('repetidos')
    await expect(c!.abrir([...votos.slice(0, 49), { ...votos[0]!, id: 'falso' }])).rejects.toThrow('inválido')
    // Un pedido rechazado no bloquea la apertura legítima.
    await expect(c!.abrir(votos.slice(0, 50))).resolves.toBeDefined()
  }, 30_000)

  it('abrir el mismo bloque con un voto más, porque la resta lo revelaría', async () => {
    const [c] = await nuevos()
    const bloque = votos.slice(0, 50)
    await c!.abrir(bloque)
    await expect(c!.abrir(votos.slice(0, 51))).rejects.toThrow('ya se contó')
    await expect(c!.abrir([...bloque].reverse())).resolves.toBeDefined()
  }, 30_000)

  it('hacerlo tampoco con dos pedidos simultáneos', async () => {
    const [c] = await nuevos()
    const r = await Promise.allSettled([c!.abrir(votos.slice(0, 50)), c!.abrir(votos.slice(0, 51))])
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected'])
  }, 30_000)

  it('trabajar con una consulta alterada', async () => {
    const alterada = structuredClone(consulta) as any
    alterada.config.umbral = 3
    await expect(Custodio.crear(1, alterada, partesPara(1))).rejects.toThrow()
    const otroTexto = structuredClone(consulta) as any
    otroTexto.config.preguntas[0].texto = 'Otra cosa'
    await expect(Custodio.crear(1, otroTexto, partesPara(1))).rejects.toThrow('alterada')
  })
})
