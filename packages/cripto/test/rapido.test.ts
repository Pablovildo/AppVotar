// El verificador rápido tiene que responder siempre lo mismo que el de referencia.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createDisjunctiveProof } from 'threshold-elgamal/proofs'
import { encryptAdditiveWithRandomness } from 'threshold-elgamal/elgamal'
import { ristretto255 } from '@noble/curves/ed25519.js'
import { aPrueba, contexto, escalarAleatorio, GRUPO } from '../src/base.ts'
import { crearMotor } from '../src/rapido.ts'
import {
  cifrarVoto, combinarPartesDeApertura, EN_BLANCO, sumarTablas, sumarVotos, usarMotor, verificarParte, verificarVoto,
  type Consulta, type Resultado, type Voto,
} from '../src/index.ts'
import { verificarVotoLento } from '../src/voto.ts'
import { abrirEntre, firmar, config, contar, eleccion, preparar, prepararVotos } from './ayuda.ts'

const { consulta, votos, custodios } = await prepararVotos(60)
const motor = crearMotor(3)
afterAll(() => usarMotor(undefined))
const rapido = async (c: Consulta, v: unknown) => (await motor.verificar(c, [v as Voto])) !== null
/** Las dos versiones, que tienen que coincidir. */
const veredicto = async (c: Consulta, v: unknown) => {
  const [a, b] = await Promise.all([rapido(c, v), verificarVotoLento(c, v as Voto)])
  expect(a).toBe(b)
  return a
}

describe('el verificador rápido', () => {
  it('acepta los mismos votos y da las mismas sumas, en una tanda o en varias', async () => {
    for (const v of votos.slice(0, 5)) expect(await veredicto(consulta, v)).toBe(true)
    usarMotor(undefined)
    const { sumas } = await sumarVotos(consulta, votos)
    expect(await motor.verificar(consulta, votos)).toEqual(sumas)
    for (const hilos of [1, 2, 7]) expect(await crearMotor(hilos).verificar(consulta, votos)).toEqual(sumas)
    const tablas = [{ dimension: 'sexo', grupos: [{ nombre: 'F', votos: votos.slice(0, 50).map((v) => v.id) }, { nombre: 'M', votos: votos.slice(5).map((v) => v.id) }] }] as const
    const lentas = await sumarTablas(consulta, votos, tablas)
    usarMotor(motor)
    expect(await sumarTablas(consulta, votos, tablas)).toEqual(lentas)
    expect(await sumarVotos(consulta, votos)).toEqual({ ...(await sumarVotos(consulta, votos)), sumas })
  }, 60_000)

  it('rechaza un voto con cualquier dato cambiado', async () => {
    const base = votos[0]!
    // Todas las hojas del voto: se cambia un dígito de cada una.
    const hojas: (string | number)[][] = []
    const recorrer = (v: unknown, camino: (string | number)[]) => {
      if (typeof v === 'string') return void hojas.push(camino)
      for (const [k, x] of Object.entries(v as object)) recorrer(x, [...camino, Array.isArray(v) ? Number(k) : k])
    }
    recorrer(base, [])
    expect(hojas).toHaveLength(2 + 2 * (1 + 3 * 6 + 2))
    const cambiados = hojas.map((camino) => {
      const v = structuredClone(base) as any
      const padre = camino.slice(0, -1).reduce((o, k) => o[k], v)
      const k = camino.at(-1)!
      const i = Math.floor(Math.random() * padre[k].length)
      padre[k] = padre[k].slice(0, i) + (padre[k][i] === '1' ? '2' : '1') + padre[k].slice(i + 1)
      return v
    })
    for (const v of cambiados) expect(await rapido(consulta, v)).toBe(false)
    for (const v of cambiados.filter((_, i) => i % 5 === 0)) expect(await verificarVotoLento(consulta, v)).toBe(false)
  }, 60_000)

  it('un solo voto malo invalida el lote, esté donde esté', async () => {
    for (const i of [0, 19, 20, 59]) {
      const lote = [...votos]
      lote[i] = { ...votos[i]!, id: 'otro' }
      expect(await motor.verificar(consulta, lote)).toBeNull()
    }
  })

  it('coincide en los casos límite', async () => {
    const con = (f: (v: any) => void) => {
      const v = structuredClone(votos[1]!) as any
      f(v)
      return v
    }
    const opcion = (v: any) => v.respuestas[0].opciones[0]
    const q = GRUPO.q.toString(16)
    const cero = '0'.repeat(64)
    // Mismo valor escrito con ceros adelante: las dos lo leen igual.
    expect(await veredicto(consulta, con((v) => (opcion(v).prueba[0].d = opcion(v).prueba[0].d.padStart(64, '0'))))).toBe(true)
    const malos = [
      {}, null, 'x', { ...votos[1], respuestas: [] }, { ...votos[1], respuestas: [null, null] }, { ...votos[1], id: '' }, { ...votos[1], id: '  ' },
      con((v) => (opcion(v).prueba[0].d = (BigInt('0x' + opcion(v).prueba[0].d) + GRUPO.q).toString(16))), // Fuera de rango, mismo resto.
      con((v) => (opcion(v).prueba[0].r = q)),
      con((v) => (opcion(v).prueba[0].r = '')),
      con((v) => (opcion(v).prueba[0].r = '-1')),
      con((v) => (opcion(v).prueba[0].r = 5)),
      con((v) => opcion(v).prueba.pop()),
      con((v) => opcion(v).prueba.push(opcion(v).prueba[0])),
      con((v) => opcion(v).prueba.reverse()),
      con((v) => (opcion(v).cifrado.c1 = cero)), // Punto neutro.
      con((v) => (opcion(v).cifrado.c2 = cero)),
      con((v) => (opcion(v).cifrado.c1 = 'f'.repeat(64))), // No es un punto.
      con((v) => (opcion(v).cifrado.c1 = opcion(v).cifrado.c1.toUpperCase())),
      con((v) => v.respuestas.reverse()),
      con((v) => v.respuestas[0].opciones.pop()),
      con((v) => (v.respuestas[1].pruebaSuma = v.respuestas[0].pruebaSuma)),
    ]
    for (const m of malos) expect(await veredicto(consulta, m)).toBe(false)
    const otra = await preparar({ ...config, id: 'otra' })
    expect(await veredicto(otra.consulta, votos[0])).toBe(false)
    expect(await veredicto({ ...consulta, clavePublica: otra.consulta.clavePublica }, votos[0])).toBe(false)
    // Con una clave inválida el rápido no responde, y decide el de referencia.
    await expect(rapido({ ...consulta, clavePublica: cero }, votos[0])).rejects.toThrow()
    expect(await verificarVotoLento({ ...consulta, clavePublica: cero }, votos[0]!)).toBe(false)
  }, 60_000)

  it('no acepta un voto doble ni dos opciones marcadas, aunque el resto esté bien hecho', async () => {
    // Un votante deshonesto que arma sus propias pruebas con la biblioteca.
    const { Point } = ristretto255
    const armar = async (mensajes: bigint[], sumaDice = 1n) => {
      const v = structuredClone(votos[2]!) as any
      let total = 0n
      v.respuestas[0].opciones = await Promise.all(mensajes.map(async (m, i) => {
        const k = escalarAleatorio()
        total = (total + k) % GRUPO.q
        const cifrado = encryptAdditiveWithRandomness(m, consulta.clavePublica, k, 5n)
        const ctx = contexto(consulta.huella, v.id, 'voto/opcion/p1', { optionIndex: i + 1 })
        return { cifrado, prueba: (await createDisjunctiveProof(m > 1n ? 1n : m, k, cifrado, consulta.clavePublica, [0n, 1n], GRUPO, ctx)).branches.map(aPrueba) }
      }))
      const suma = v.respuestas[0].opciones.reduce((s: any, o: any) => ({ c1: s.c1.add(Point.fromHex(o.cifrado.c1)), c2: s.c2.add(Point.fromHex(o.cifrado.c2)) }), { c1: Point.ZERO, c2: Point.ZERO })
      const cifrado = { c1: suma.c1.toHex(), c2: suma.c2.toHex() } as any
      v.respuestas[0].pruebaSuma = aPrueba((await createDisjunctiveProof(sumaDice, total, cifrado, consulta.clavePublica, [sumaDice], GRUPO, contexto(consulta.huella, v.id, 'voto/suma/p1'))).branches[0]!)
      return v
    }
    expect(await veredicto(consulta, await armar([0n, 1n, 0n]))).toBe(true) // Hecho con la biblioteca, vale.
    expect(await veredicto(consulta, await armar([1n, 1n, 0n]))).toBe(false)
    expect(await veredicto(consulta, await armar([0n, 0n, 0n]))).toBe(false)
    expect(await veredicto(consulta, await armar([1n, 1n, 0n], 2n))).toBe(false)
    expect(await veredicto(consulta, await armar([2n, 0n, 0n], 2n))).toBe(false)
    expect(await veredicto(consulta, await armar([2n, 0n, 0n]))).toBe(false)
  }, 60_000)

  it('funciona con muchas opciones, nombres con tildes y varias consultas a la vez', async () => {
    const grande = await preparar({
      ...config, id: 'grande-ñ',
      preguntas: [{ id: 'única ✓', texto: '¿?', opciones: [...Array.from({ length: 30 }, (_, i) => `Opción ${i}`), EN_BLANCO] }],
    })
    const v = await cifrarVoto(grande.consulta, 'señal-ü', { 'única ✓': 'Opción 7' })
    expect(await veredicto(grande.consulta, v)).toBe(true)
    const r = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? rapido(grande.consulta, v) : rapido(consulta, votos[i]))))
    expect(r.every(Boolean)).toBe(true)
  }, 60_000)

  it('coincide al revisar y juntar las partes de los custodios', async () => {
    const conjunto = await sumarVotos(consulta, votos)
    const [a, b, c] = await abrirEntre(custodios, votos.map((v) => firmar(consulta, v)))
    const los = async <T>(f: () => Promise<T>) => {
      usarMotor(undefined)
      const lento = await f().catch((e) => e.message)
      usarMotor(motor)
      expect(await f().catch((e) => e.message)).toEqual(lento)
      return lento
    }
    const parte = (cambio: (p: any) => void) => {
      const p = structuredClone(b!) as any
      cambio(p)
      return p as typeof a
    }
    expect(await los(() => verificarParte(consulta, conjunto, a!))).toBe(true)
    for (const mala of [
      parte((p) => (p.custodio = 1)), parte((p) => (p.custodio = 9)), parte((p) => (p.apertura = 'x')), parte((p) => p.valores.pop()),
      parte((p) => (p.valores[5].parte.index = 1)), parte((p) => (p.valores[5].parte.value = c!.valores[5]!.parte.value)),
      parte((p) => (p.valores[0].parte.value = '0'.repeat(64))), parte((p) => (p.valores[2].prueba.d = '1')),
      parte((p) => (p.valores[2].prueba.r = GRUPO.q.toString(16))), parte((p) => ([p.valores[0], p.valores[1]] = [p.valores[1], p.valores[0]])),
    ]) expect(await los(() => verificarParte(consulta, conjunto, mala!))).toBe(false)
    expect(await los(() => verificarParte(consulta, { ...conjunto, sumas: [...conjunto.sumas].reverse() }, a!))).toBe(false)

    for (const juntas of [[a!, b!], [c!, a!], [a!, b!, c!]]) {
      const r = await los(() => combinarPartesDeApertura(consulta, conjunto, juntas)) as Resultado
      expect(r).toEqual(contar(0, 60))
    }
    const aviso = vi.spyOn(console, 'error').mockImplementation(() => {})
    // El total no entra en la cantidad de votos que se dice abrir.
    expect(await los(() => combinarPartesDeApertura(consulta, { ...conjunto, cantidad: 10 }, [a!, b!]))).toMatch(/bound|cierran/)
    aviso.mockRestore()
  }, 60_000)

  it('si falla, se usa el de referencia', async () => {
    const aviso = vi.spyOn(console, 'error').mockImplementation(() => {})
    const roto = async () => { throw new Error('sin memoria') }
    usarMotor({ verificar: roto, sumar: roto, verificarParte: roto, combinar: roto })
    expect(await verificarVoto(consulta, votos[3]!)).toBe(true)
    expect(await verificarVoto(consulta, { ...votos[3]!, id: 'x' })).toBe(false)
    expect(aviso).toHaveBeenCalledTimes(2)
    aviso.mockRestore()
    usarMotor(motor)
  })

  it('si se cae un hilo, el pedido se resuelve igual y el siguiente usa uno nuevo', async () => {
    const aviso = vi.spyOn(console, 'error').mockImplementation(() => {})
    usarMotor(crearMotor(2))
    const envio = vi.spyOn(Worker.prototype, 'postMessage').mockImplementationOnce(function (this: Worker) { void this.terminate() })
    expect(await verificarVoto(consulta, votos[4]!)).toBe(true)
    expect(aviso).toHaveBeenCalledTimes(1)
    expect((await Promise.all(votos.slice(0, 10).map((v) => verificarVoto(consulta, v)))).every(Boolean)).toBe(true)
    expect(aviso).toHaveBeenCalledTimes(1)
    envio.mockRestore()
    aviso.mockRestore()
    usarMotor(motor)
  })

  it('el binario es el que se anotó al compilarlo', () => {
    const archivo = (f: string) => readFileSync(new URL(`../nativo/${f}`, import.meta.url))
    expect(createHash('sha256').update(archivo('verificador.wasm')).digest('hex')).toBe(archivo('verificador.sha256').toString().split(' ')[0])
  })

  it('cifra distinto cada vez y sin repetir números de un solo uso', async () => {
    const a = await cifrarVoto(consulta, 'x', eleccion(1)), b = await cifrarVoto(consulta, 'x', eleccion(1))
    const numeros = [a, b].flatMap((v) => v.respuestas.flatMap((r) => [...r.opciones.flatMap((o) => [o.cifrado.c1, o.cifrado.c2, ...o.prueba.flatMap((p) => [p.d, p.r])]), r.pruebaSuma.d, r.pruebaSuma.r]))
    expect(new Set(numeros).size).toBe(numeros.length)
  })
})
