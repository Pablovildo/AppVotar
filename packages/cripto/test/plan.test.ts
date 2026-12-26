import { describe, expect, it } from 'vitest'
import { buscarAislados, combinarPartesDeApertura, Custodio, menorDiferencia, revisarPlan, sumarTablas, type Tabla } from '../src/index.ts'
import { config, eleccion, memoriaVacia, prepararVotos } from './ayuda.ts'

const de = (n: number, f: (i: number) => number) => Int32Array.from({ length: n }, (_, i) => f(i))
const ids = (desde: number, hasta: number) => Array.from({ length: hasta - desde }, (_, i) => `voto-${desde + i}`)
const tabla = (dimension: Tabla['dimension'], ...grupos: string[][]): Tabla => ({ dimension, grupos: grupos.map((votos, i) => ({ nombre: `g${i}`, votos })) })

describe('búsqueda de personas aisladas', () => {
  it('detecta un bloque y un grupo que difieren en una persona', () => {
    const bloque = de(150, (i) => Math.floor(i / 50))
    const grupo = de(150, (i) => (i <= 50 ? 0 : 1))
    expect(menorDiferencia(bloque, grupo)).toBe(1)
  })

  it('detecta uniones de varios grupos, no solo pares', () => {
    // Los grupos 0 y 1 juntos son los bloques 0 y 1 más tres personas.
    const bloque = de(400, (i) => Math.floor(i / 100))
    const grupo = de(400, (i) => (i < 203 ? i % 2 : 2 + (i % 2)))
    expect(menorDiferencia(bloque, grupo)).toBe(3)
  })

  it('coincide con probar todas las uniones posibles', () => {
    for (let caso = 0; caso < 60; caso++) {
      const a = de(40, (i) => (i < 4 ? i : Math.floor(Math.random() * 4)))
      const b = de(40, (i) => (i < 4 ? i : Math.random() < 0.8 ? a[i]! : Math.floor(Math.random() * 4)))
      let mejor = Infinity
      for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) {
        const n = a.reduce((s, g, i) => s + (((x >> g) & 1) !== ((y >> b[i]!) & 1) ? 1 : 0), 0)
        if (n) mejor = Math.min(mejor, n)
      }
      expect(menorDiferencia(a, b)).toBe(mejor)
    }
  })

  it('detecta tres tablas seguras de a pares que juntas aíslan a alguien', async () => {
    const a = de(240, (i) => i % 2), b = de(240, (i) => (i >> 1) % 2)
    const c = de(240, (i) => (i ? a[i]! + b[i]! : 2))
    expect(Math.min(menorDiferencia(a, b), menorDiferencia(a, c), menorDiferencia(b, c))).toBeGreaterThanOrEqual(50)
    expect(await buscarAislados([a, b, c], 50, 0.5)).toBe(1)
    expect(await buscarAislados([a, b], 50, 0.2)).toBeGreaterThanOrEqual(50)
  })
})

describe('revisión del plan', () => {
  const bloques = [ids(0, 50), ids(50, 100), ids(100, 200)]
  const pares = ids(0, 200).filter((_, i) => i % 2 === 0), impares = ids(0, 200).filter((_, i) => i % 2)
  const revisar = (...t: Tabla[]) => revisarPlan(config, bloques, t, 0.2)
  it('acepta un plan sano', () => expect(revisar(tabla('sexo', pares, impares))).resolves.toBeUndefined())
  it.each<[string, Tabla[], string]>([
    ['sin tablas', [], 'anunció'],
    ['una dimensión no anunciada', [tabla('ciudad', pares, impares)], 'anunció'],
    ['una dimensión repetida', [tabla('sexo', pares, impares), tabla('sexo', pares, impares)], 'anunció'],
    ['un grupo chico', [tabla('sexo', ids(0, 49), ids(49, 200))], 'debajo del mínimo'],
    ['votos que faltan', [tabla('sexo', pares, impares.slice(1))], 'faltan'],
    ['votos ajenos', [tabla('sexo', pares, [...impares, 'otro'])], 'ajenos'],
    ['votos en dos grupos', [tabla('sexo', pares, [...impares, pares[0]!])], 'repetidos'],
    ['un grupo casi igual a un bloque', [tabla('sexo', ids(0, 51), ids(51, 200))], 'restar dos tablas'],
  ])('rechaza %s', (_caso, t, motivo) => expect(revisar(...t)).rejects.toThrow(motivo))
})

describe('el custodio con las tablas', async () => {
  const { consulta, partesPara, votos } = await prepararVotos(110)
  const bloques = [votos.slice(0, 50), votos.slice(50)]
  const grupo = (r: number) => votos.map((v) => v.id).filter((_, i) => i % 2 === r)
  const plan = { bloques, tablas: [tabla('sexo', grupo(0), grupo(1))] }
  const nuevo = (n: number, memoria = memoriaVacia()) => Custodio.crear(n, consulta, partesPara(n), memoria)

  it('abre los grupos y los totales son correctos', async () => {
    const partes = await Promise.all([1, 3].map(async (n) => (await nuevo(n)).abrirTablas(plan, 0.2)))
    const conjuntos = await sumarTablas(consulta, votos, plan.tablas)
    const r = await Promise.all(conjuntos.map((c, i) => combinarPartesDeApertura(consulta, c, partes.map((p) => p[i]!))))
    const plaza = (resto: number) => votos.filter((_, i) => i % 2 === resto && eleccion(i).p1 === 'Plaza').length
    expect(r.map((x) => x.p1!.Plaza)).toEqual([plaza(0), plaza(1)])
  }, 60_000)

  it('acepta un solo plan, también después de reiniciarse, y luego solo los bloques de ese plan', async () => {
    const memoria = memoriaVacia()
    const c = await nuevo(1, memoria)
    await c.abrir(bloques[0]!)
    await c.abrirTablas(plan, 0.2)
    await expect(c.abrirTablas(plan, 0.2)).resolves.toHaveLength(2) // reintentar es seguro
    const otro = { bloques, tablas: [tabla('edad', grupo(0), grupo(1))] }
    const despues = await nuevo(1, memoria)
    await expect(despues.abrirTablas(otro, 0.2)).rejects.toThrow('otro plan')
    await expect(despues.abrir(votos.slice(50, 100))).rejects.toThrow('ya se contó')
    await expect(despues.abrir(bloques[1]!)).resolves.toBeDefined()
  }, 60_000)

  it('rechaza un plan que miente sobre los bloques abiertos, y sigue sirviendo para el verdadero', async () => {
    const c = await nuevo(2)
    await c.abrir(bloques[0]!)
    await expect(c.abrirTablas({ ...plan, bloques: [votos.slice(0, 51), votos.slice(51)] }, 0.2)).rejects.toThrow('no coincide')
    await expect(c.abrirTablas({ ...plan, bloques: [bloques[1]!] }, 0.2)).rejects.toThrow('no coincide')
    const falso = structuredClone(plan) as any
    falso.bloques[1][0].respuestas[0].opciones.reverse()
    await expect(c.abrirTablas(falso, 0.2)).rejects.toThrow('inválido')
    await expect(c.abrirTablas(plan, 0.2)).resolves.toHaveLength(2)
  }, 60_000)
})
