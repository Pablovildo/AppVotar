import { describe, expect, it } from 'vitest'
import {
  avalesRecomendados, combinarApertura, combinarPartes, congelarConsulta, generarAporte, toleranciaDeCustodios, validarConfig,
  verificarAval, type Custodio,
} from '../src/index.ts'
import { abrirEntre, config, prepararVotos } from './ayuda.ts'

const { consulta, nuevos, partesPara, votos, firmados } = await prepararVotos(100)

describe('la apertura', () => {
  it('exige el umbral y detecta a un custodio que miente o se repite', async () => {
    const bloque = votos.slice(0, 50)
    const [pa, pb, pc] = await abrirEntre(await nuevos(), firmados.slice(0, 50))
    await expect(combinarApertura(consulta, bloque, [pa!])).rejects.toThrow('suficientes')
    await expect(combinarApertura(consulta, bloque, [pa!, pa!])).rejects.toThrow('repetido')
    const falsa = structuredClone(pb!) as any
    falsa.valores[0].parte.value = pc!.valores[0]!.parte.value
    await expect(combinarApertura(consulta, bloque, [pa!, falsa])).rejects.toThrow('custodio 2')
    // Una parte de un bloque no sirve para otro.
    await expect(combinarApertura(consulta, votos.slice(50, 100), [pa!, pb!])).rejects.toThrow('inválida')
  }, 60_000)

  it('nadie entrega su parte sin las firmas de los demás sobre los mismos votos', async () => {
    const [a, b, c] = await nuevos() as [Custodio, Custodio, Custodio]
    const bloque = firmados.slice(0, 50), conOtro = firmados.slice(0, 51)
    const de = (x: typeof bloque) => x.map((v) => v.voto)
    // El ataque: a Ana le muestran el bloque, y a Beto el mismo con un voto más. Caro colabora con los dos.
    const [deAna, deBeto, deCaro] = [await a.avalar(bloque), await b.avalar(conOtro), await c.avalar(bloque)]
    await expect(a.abrir(de(bloque), [deAna, deCaro, deBeto])).rejects.toThrow('hay 2 válidas de 3')
    await expect(b.abrir(de(conOtro), [deAna, deBeto, deCaro])).rejects.toThrow('hay 1 válidas de 3')
    // Ni repitiendo una firma, ni atribuyéndosela a otro, ni con la firma de otra cosa.
    await expect(a.abrir(de(bloque), [deAna, deCaro, deCaro])).rejects.toThrow('Faltan firmas')
    await expect(a.abrir(de(bloque), [deAna, deCaro, { ...deCaro, custodio: 2 }])).rejects.toThrow('Faltan firmas')
    await expect(a.abrir(de(bloque), [deAna, deCaro, { ...deBeto, apertura: deAna.apertura }])).rejects.toThrow('Faltan firmas')
    await expect(a.abrir(de(conOtro), [deAna, deBeto, deCaro])).rejects.toThrow('no es el que se firmó')
    expect(verificarAval(consulta, 'bloque', deAna.apertura, deAna)).toBe(true)
    expect(verificarAval(consulta, 'tablas', deAna.apertura, deAna)).toBe(false)
  }, 60_000)

  it('la cantidad recomendada de firmas da la mayor resistencia posible', () => {
    expect([[3, 2], [4, 3], [5, 3], [7, 4]].map(([n, k]) => {
      const f = avalesRecomendados(n!, k!)
      return [f, toleranciaDeCustodios(n!, k!, f)]
    })).toEqual([[3, 1], [4, 2], [4, 2], [6, 3]])
    expect(toleranciaDeCustodios(3, 2, 2)).toBe(0)
  })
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
    ['menos firmas que el umbral', { avales: 1 }],
    ['más firmas que custodios', { avales: 4 }],
    ['sin clave de identidad', { habilita: '' }],
    ['custodio sin nombre', { nombresCustodios: ['Ana', 'Beto'] }],
  ])('rechaza %s', (_caso, cambio) => {
    expect(() => validarConfig({ ...config, ...cambio })).toThrow()
  })
})
