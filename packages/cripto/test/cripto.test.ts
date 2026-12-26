import { beforeAll, describe, expect, it } from 'vitest'
import { encryptAdditiveWithRandomness } from 'threshold-elgamal/elgamal'
import {
  bloquesPublicables, cifrarVoto, combinarApertura, combinarPartes, comprobante, congelarConsulta, Custodio,
  EN_BLANCO, generarAporte, validarConfig, verificarVoto, type Consulta, type Voto,
} from '../src/index.ts'
import { config, preparar } from './ayuda.ts'

let consulta: Consulta
let custodios: Custodio[]
let partesPara: Awaited<ReturnType<typeof preparar>>['partesPara']
let votos: Voto[]

const eleccion = (i: number) => ({
  p1: i % 5 === 0 ? EN_BLANCO : i % 2 === 0 ? 'Plaza' : 'Biblioteca',
  p2: i % 3 === 0 ? 'Este año' : 'El próximo',
})
const contar = (desde: number, hasta: number) => {
  const r = { p1: { Plaza: 0, Biblioteca: 0, [EN_BLANCO]: 0 }, p2: { 'Este año': 0, 'El próximo': 0, [EN_BLANCO]: 0 } }
  for (let i = desde; i < hasta; i++) {
    const e = eleccion(i)
    r.p1[e.p1 as 'Plaza']++
    r.p2[e.p2 as 'Este año']++
  }
  return r
}
const nuevos = () => Promise.all([1, 2, 3].map((n) => Custodio.crear(n, consulta, partesPara(n))))

beforeAll(async () => {
  ;({ consulta, custodios, partesPara } = await preparar())
  votos = await Promise.all(Array.from({ length: 107 }, (_, i) => cifrarVoto(consulta, `voto-${i}`, eleccion(i))))
}, 60_000)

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
    const otra = await preparar({ ...config, id: 'otra', custodios: 5, umbral: 3 })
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

describe('el voto', () => {
  it('es distinto cada vez, tiene el mismo tamaño y no menciona la opción', async () => {
    const a = await cifrarVoto(consulta, 'x', eleccion(1))
    const b = await cifrarVoto(consulta, 'x', eleccion(1))
    expect(a.respuestas[0]!.opciones[0]!.cifrado).not.toEqual(b.respuestas[0]!.opciones[0]!.cifrado)
    expect(comprobante(a)).not.toBe(comprobante(b))
    for (const texto of ['Plaza', 'Biblioteca', EN_BLANCO, 'próximo']) expect(JSON.stringify(a)).not.toContain(texto)
    expect(await verificarVoto(consulta, JSON.parse(JSON.stringify(a)))).toBe(true)
  })

  it('exige responder todas las preguntas', async () => {
    await expect(cifrarVoto(consulta, 'x', { p1: 'Plaza' })).rejects.toThrow()
  })

  it('no puede copiarse con otro id ni usarse en otra consulta', async () => {
    expect(await verificarVoto(consulta, { ...votos[0]!, id: 'copia' })).toBe(false)
    const otra = await preparar({ ...config, id: 'otra' })
    expect(await verificarVoto(otra.consulta, votos[0]!)).toBe(false)
    expect(await verificarVoto(otra.consulta, { ...votos[0]!, consulta: otra.consulta.huella })).toBe(false)
  })

  it('no puede valer doble, ni mezclar opciones, ni venir mal formado', async () => {
    const v = structuredClone(votos[0]!) as any
    v.respuestas[0].opciones[0].cifrado = encryptAdditiveWithRandomness(2n, consulta.clavePublica, 7n, 2n)
    expect(await verificarVoto(consulta, v)).toBe(false)
    const w = structuredClone(votos[0]!) as any
    w.respuestas[0].opciones.reverse()
    expect(await verificarVoto(consulta, w)).toBe(false)
    for (const malo of [{}, null, { ...votos[0], respuestas: [] }, { ...votos[0], respuestas: [null, null] }])
      expect(await verificarVoto(consulta, malo as any)).toBe(false)
  })

  it('no acepta dos opciones marcadas, aunque cada una sea válida', async () => {
    const a = await cifrarVoto(consulta, 'z', { ...eleccion(1), p1: 'Plaza' })
    const b = await cifrarVoto(consulta, 'z', { ...eleccion(1), p1: 'Biblioteca' })
    const v = structuredClone(a) as any
    v.respuestas[0].opciones[1] = b.respuestas[0]!.opciones[1]
    expect(await verificarVoto(consulta, v)).toBe(false)
  })
})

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

describe('la apertura', () => {
  it('exige el umbral y detecta a un custodio que miente o se repite', async () => {
    const [a, b, c] = await nuevos()
    const bloque = votos.slice(0, 50)
    const [pa, pb, pc] = await Promise.all([a!.abrir(bloque), b!.abrir(bloque), c!.abrir(bloque)])
    await expect(combinarApertura(consulta, bloque, [pa!])).rejects.toThrow('suficientes')
    await expect(combinarApertura(consulta, bloque, [pa!, pa!])).rejects.toThrow('repetido')
    const falsa = structuredClone(pb!) as any
    falsa.valores[0].parte.value = pc!.valores[0]!.parte.value
    await expect(combinarApertura(consulta, bloque, [pa!, falsa])).rejects.toThrow('custodio 2')
    // Una parte de un bloque no sirve para otro.
    await expect(combinarApertura(consulta, votos.slice(50, 100), [pa!, pb!])).rejects.toThrow('inválida')
  }, 60_000)
})

describe('las claves', () => {
  it('detecta una parte secreta o un aporte alterado', async () => {
    const partes = partesPara(1).map((p, i) => (i === 1 ? { ...p, valor: p.valor + 1n } : p))
    expect(() => combinarPartes(1, consulta.aportes, partes)).toThrow('custodio 2')
    const ajenos = await generarAporte('otra', 1, 3, 2)
    await expect(congelarConsulta(config, [ajenos.aporte, ...consulta.aportes.slice(1)])).rejects.toThrow('custodio 1')
  })

  it.each([[2, 2], [3, 1], [4, 2], [5, 2], [3, 4]])('rechaza %i custodios con umbral %i', (n, k) => {
    expect(() => validarConfig({ ...config, custodios: n, umbral: k })).toThrow()
  })

  it('rechaza bloques menores a 50 y preguntas sin voto en blanco', () => {
    expect(() => validarConfig({ ...config, tamanioBloque: 49 })).toThrow('50')
    expect(() => validarConfig({ ...config, preguntas: [{ id: 'p', texto: '', opciones: ['A', 'B'] }] })).toThrow('blanco')
  })
})
