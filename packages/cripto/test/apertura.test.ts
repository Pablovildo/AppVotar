import { describe, expect, it } from 'vitest'
import { combinarApertura, combinarPartes, congelarConsulta, generarAporte, validarConfig } from '../src/index.ts'
import { config, prepararVotos } from './ayuda.ts'

const { consulta, custodios, nuevos, partesPara, votos } = await prepararVotos(100)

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
    expect(() => validarConfig({ ...config, preguntas: [{ id: 'p', texto: '', opciones: ['A', 'B', 'C'] }] })).toThrow('blanco')
  })

  it.each([
    ['cierre anterior a la apertura', { cierra: config.abre }],
    ['fecha ambigua', { abre: '01/02/2030' }],
    ['edad menor a 16', { requisitos: { edadMinima: 15, lugares: [] } }],
    ['custodios repetidos', { nombresCustodios: ['Ana', 'ana ', 'Caro'] }],
    ['grupos de menos de 50', { desagregacion: { dimensiones: [], minimo: 49 } }],
    ['custodio sin nombre', { nombresCustodios: ['Ana', 'Beto'] }],
  ])('rechaza %s', (_caso, cambio) => {
    expect(() => validarConfig({ ...config, ...cambio })).toThrow()
  })
})
