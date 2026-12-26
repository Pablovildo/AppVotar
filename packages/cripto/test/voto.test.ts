import { describe, expect, it } from 'vitest'
import { encryptAdditiveWithRandomness } from 'threshold-elgamal/elgamal'
import { cifrarVoto, comprobante, EN_BLANCO, verificarVoto } from '../src/index.ts'
import { config, eleccion, preparar, prepararVotos } from './ayuda.ts'

const { consulta, votos } = await prepararVotos(1)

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
