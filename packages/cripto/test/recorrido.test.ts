import { describe, expect, it } from 'vitest'
import { bloquesPublicables, cifrarVoto, combinarApertura, type Custodio } from '../src/index.ts'
import { config, contar, eleccion, preparar, prepararVotos } from './ayuda.ts'

const { consulta, custodios, votos } = await prepararVotos(107)

describe('recorrido completo', () => {
  it('publica por bloques y suma el resto al cierre, con distintos pares de custodios', async () => {
    const [a, b, c] = custodios as [Custodio, Custodio, Custodio]
    const abrir = async ([desde, hasta]: readonly [number, number], quienes: Custodio[]) => {
      const bloque = votos.slice(desde, hasta)
      return combinarApertura(consulta, bloque, await Promise.all(quienes.map((x) => x.abrir(bloque))))
    }
    const [primero, final] = bloquesPublicables(107, 50, true)
    expect(await abrir(primero!, [a, c])).toEqual(contar(0, 50))
    expect(await abrir(final!, [b, c])).toEqual(contar(50, 107))
  }, 60_000)

  it('funciona con 3 de 5 custodios', async () => {
    const otra = await preparar({ ...config, id: 'otra', custodios: 5, umbral: 3, nombresCustodios: ['a', 'b', 'c', 'd', 'e'] })
    const vs = await Promise.all(Array.from({ length: 50 }, (_, i) => cifrarVoto(otra.consulta, `v${i}`, eleccion(i))))
    const partes = await Promise.all([1, 2, 4].map((i) => otra.custodios[i]!.abrir(vs)))
    expect(await combinarApertura(otra.consulta, vs, partes)).toEqual(contar(0, 50))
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
