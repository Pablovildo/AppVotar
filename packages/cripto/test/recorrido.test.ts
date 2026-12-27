import { describe, expect, it } from 'vitest'
import { bloquesPublicables, cifrarVoto, combinarApertura } from '../src/index.ts'
import { abrirEntre, config, contar, eleccion, firmar, preparar, prepararVotos } from './ayuda.ts'

const { consulta, custodios, votos, firmados } = await prepararVotos(107)

describe('recorrido completo', () => {
  it('publica por bloques y suma el resto al cierre, con distintos pares de custodios', async () => {
    const abrir = async ([desde, hasta]: readonly [number, number], quienes: number[]) => {
      const partes = await abrirEntre(custodios, firmados.slice(desde, hasta))
      return combinarApertura(consulta, votos.slice(desde, hasta), partes.filter((p) => quienes.includes(p.custodio)))
    }
    const [primero, final] = bloquesPublicables(107, 50, true)
    expect(await abrir(primero!, [1, 3])).toEqual(contar(0, 50))
    expect(await abrir(final!, [2, 3])).toEqual(contar(50, 107))
  }, 60_000)

  it('funciona con 3 de 5 custodios y 4 firmas, aunque falte uno', async () => {
    const otra = await preparar({ ...config, id: 'otra', custodios: 5, umbral: 3, avales: 4, nombresCustodios: ['a', 'b', 'c', 'd', 'e'] })
    const vs = await Promise.all(Array.from({ length: 50 }, (_, i) => cifrarVoto(otra.consulta, `v${i}`, eleccion(i))))
    const partes = await abrirEntre([0, 1, 2, 4].map((i) => otra.custodios[i]!), vs.map((v) => firmar(otra.consulta, v)))
    expect(await combinarApertura(otra.consulta, vs, partes.slice(1))).toEqual(contar(0, 50))
  }, 60_000)
})

describe('bloques', () => {
  it.each([
    [99, false, []],
    [100, false, [[0, 50]]],
    [107, false, [[0, 50]]],
    [107, true, [[0, 50], [50, 107]]],
    [100, true, [[0, 50], [50, 100]]],
    [49, true, []],
    [50, true, [[0, 50]]],
    [0, true, []],
  ])('%i votos, cerrada=%s', (n, cerrada, esperado) => {
    expect(bloquesPublicables(n, 50, cerrada)).toEqual(esperado)
  })
})
