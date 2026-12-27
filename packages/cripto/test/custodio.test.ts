import { describe, expect, it } from 'vitest'
import { firmarVoto, nuevaClaveDeFirma } from '../src/index.ts'
import { firmar, memoriaVacia, prepararVotos } from './ayuda.ts'

const { consulta, crear, nuevos, votos, firmados } = await prepararVotos(51)

describe('el custodio se niega a', () => {
  it('firmar menos votos que el mínimo', async () => {
    const [c] = await nuevos()
    await expect(c!.avalar(firmados.slice(0, 1))).rejects.toThrow('mínimo')
    await expect(c!.avalar(firmados.slice(0, 49))).rejects.toThrow('mínimo')
  })

  it('completar el mínimo con votos repetidos o inválidos', async () => {
    const [c] = await nuevos()
    await expect(c!.avalar([...firmados.slice(0, 49), firmados[0]!])).rejects.toThrow('repetidos')
    await expect(c!.avalar([...firmados.slice(0, 49), firmar(consulta, { ...votos[0]!, id: 'falso' })])).rejects.toThrow('inválido')
    // Un pedido rechazado no bloquea la apertura legítima.
    await expect(c!.avalar(firmados.slice(0, 50))).resolves.toBeDefined()
  }, 30_000)

  it('firmar el mismo bloque con un voto más, porque la resta lo revelaría', async () => {
    const [c] = await nuevos()
    const bloque = firmados.slice(0, 50)
    await c!.avalar(bloque)
    await expect(c!.avalar(firmados.slice(0, 51))).rejects.toThrow('ya se contó')
    await expect(c!.avalar([...bloque].reverse())).resolves.toBeDefined()
  }, 30_000)

  it('hacerlo tampoco con dos pedidos simultáneos', async () => {
    const [c] = await nuevos()
    const r = await Promise.allSettled([c!.avalar(firmados.slice(0, 50)), c!.avalar(firmados.slice(0, 51))])
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected'])
  }, 30_000)

  it('olvidar lo que firmó antes de reiniciarse, ni firmar nada si no pudo anotarlo', async () => {
    const memoria = memoriaVacia()
    const antes = await crear(1, memoria)
    await antes.avalar(firmados.slice(0, 50))
    const despues = await crear(1, memoria)
    await expect(despues.avalar(firmados.slice(0, 51))).rejects.toThrow('ya se contó')

    const rota = { leer: async () => [], anotar: () => Promise.reject(new Error('disco lleno')) }
    await expect((await crear(1, rota)).avalar(firmados.slice(0, 50))).rejects.toThrow('disco lleno')
  }, 30_000)

  it('trabajar con una consulta alterada', async () => {
    const alterada = structuredClone(consulta) as any
    alterada.config.umbral = 3
    await expect(crear(1, memoriaVacia(), alterada)).rejects.toThrow()
    const otroTexto = structuredClone(consulta) as any
    otroTexto.config.preguntas[0].texto = 'Otra cosa'
    await expect(crear(1, memoriaVacia(), otroTexto)).rejects.toThrow('alterada')
  })

  it('contar votos que identidad no habilitó, o que no firmó su dueño', async () => {
    const [c] = await nuevos()
    const con = (malo: (typeof firmados)[number]) => c!.avalar([...firmados.slice(0, 49), malo])
    const { voto, credencial } = firmados[49]!
    await expect(con(firmar(consulta, voto, nuevaClaveDeFirma()))).rejects.toThrow('habilitación') // otra "identidad"
    await expect(con({ voto, credencial: firmados[50]!.credencial })).rejects.toThrow('habilitación') // la de otra persona
    // Quien opera el servidor tiene la habilitación de esta persona, pero no su clave: no puede cambiarle el voto.
    await expect(con({ voto: votos[49]!, credencial: { ...credencial, firma: firmados[48]!.credencial.firma } })).rejects.toThrow('habilitación')
    await expect(con(firmarVoto(consulta, voto, nuevaClaveDeFirma(), credencial.habilitacion))).rejects.toThrow('habilitación')
    await expect(con({ voto } as never)).rejects.toThrow('habilitación')
    await expect(con(firmados[49]!)).resolves.toBeDefined()
  }, 30_000)
})
