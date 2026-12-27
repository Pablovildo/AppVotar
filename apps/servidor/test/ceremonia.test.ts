import { abrirHerramienta, sumarse, type Pedir } from '@appvotar/custodio'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { configDemo } from '../src/consulta-demo.ts'
import { guardarBorrador, pedirClaves, publicar, volverABorrador } from '../src/votacion/consultas.ts'
import { preparar } from './ayuda.ts'

let t: Awaited<ReturnType<typeof preparar>>
beforeAll(async () => { t = await preparar() }, 60_000)
afterAll(() => t.cerrar())

let serie = 0
const invitar = async () => {
  const config = { ...configDemo('ab'.repeat(32)), id: `c${++serie}` }
  const invitaciones = await t.bdV.transaccion(async (q) => {
    await guardarBorrador(q, config)
    return pedirClaves(q, config.id)
  })
  const archivo = (n: number) => join(t.carpeta, `${config.id}-${n}.json`)
  const unirse = (n: number, pedir = t.pedir) =>
    sumarse({ archivo: archivo(n), servidor: 'http://x', invitacion: invitaciones[n - 1]!.invitacion, pedir, aceptar: async () => true })
  const avanzar = async (n: number, comparar = async (_codigo: string) => true, pedir: Pedir = t.pedir) => {
    const h = await abrirHerramienta(archivo(n), pedir)
    try {
      return await h.ceremonia(comparar)
    } finally {
      h.cerrar()
    }
  }
  return { id: config.id, invitaciones, archivo, unirse, avanzar, publicar: () => t.bdV.transaccion((q) => publicar(q, config.id)) }
}

it('genera la clave paso a paso, con el mismo código para todos', async () => {
  const c = await invitar()
  await c.unirse(1)
  expect(await c.avanzar(1)).toMatchObject({ paso: 'faltan-aportes', faltan: ['Universidad Ficticia', 'ONG de Prueba'] })
  await c.unirse(2)
  await c.unirse(3)
  const codigos: string[] = []
  const anotar = async (codigo: string) => !!codigos.push(codigo)
  for (const n of [1, 2]) expect((await c.avanzar(n, anotar)).paso).toBe('faltan-partes')
  await expect(c.publicar()).rejects.toThrow('faltan custodios')
  expect((await c.avanzar(3, anotar)).paso).toBe('faltan-confirmaciones')
  expect(new Set(codigos).size).toBe(1)
  await c.avanzar(1, anotar)
  const fin = await c.avanzar(2, anotar)
  expect(codigos).toHaveLength(3) // cada uno compara una sola vez
  // Volver a mirar antes de la publicación no es un error.
  const h = await abrirHerramienta(c.archivo(1), t.pedir)
  expect(await h.pendientes()).toEqual({ firmar: [], abrir: [], faltan: [] })
  expect(await h.tablas()).toBeNull()
  h.cerrar()
  const consulta = await c.publicar()
  expect(fin).toEqual({ paso: 'lista', huella: consulta.huella })
}, 60_000)

it('el servidor nunca recibe una parte de la clave sin cifrar', async () => {
  const c = await invitar()
  for (const n of [1, 2, 3]) await c.unirse(n)
  const secretos = [1, 2, 3].flatMap((n) => {
    const d = JSON.parse(readFileSync(c.archivo(n), 'utf8'))
    return [d.ficha, d.claveFirma, d.transporte.privada, ...d.partes.map((p: { valor: string }) => p.valor)] as string[]
  })
  for (const n of [1, 2, 3, 1, 2]) await c.avanzar(n)
  const [fila] = await t.bdV.consultar('SELECT json_agg(custodios)::text AS todo FROM custodios WHERE consulta_id = $1', [c.id])
  for (const s of secretos) expect(fila!.todo).not.toContain(s)
  // Al terminar, cada custodio conserva solo las partes que le corresponden.
  expect(JSON.parse(readFileSync(c.archivo(1), 'utf8')).partes.every((p: { para: number }) => p.para === 1)).toBe(true)
}, 60_000)

it('un servidor que cambia claves produce códigos distintos y no recibe nada', async () => {
  const c = await invitar()
  for (const n of [1, 2, 3]) await c.unirse(n)
  const enviados: string[] = []
  const tramposo: Pedir = async (ruta, ficha, cuerpo) => {
    if (cuerpo) enviados.push(ruta)
    const r = await t.pedir(ruta, ficha, cuerpo)
    // Al custodio 1 le muestra la clave de transporte del 3 en lugar de la del 2.
    if (ruta === 'custodio/ceremonia') r.participantes[1].transporte = r.participantes[2].transporte
    return r
  }
  let visto = ''
  await expect(c.avanzar(1, async (x) => { visto = x; return false }, tramposo)).rejects.toThrow('no coinciden')
  expect(enviados).toEqual([])
  let real = ''
  await c.avanzar(2, async (x) => { real = x; return true })
  expect(visto).not.toBe(real)

  const suplanta: Pedir = async (ruta, ficha, cuerpo) => {
    const r = await t.pedir(ruta, ficha, cuerpo)
    if (ruta === 'custodio/ceremonia') r.participantes[2].aporte = r.participantes[1].aporte
    return r
  }
  await expect(c.avanzar(3, undefined, suplanta)).rejects.toThrow('no es la tuya')
}, 60_000)

it('una invitación sirve una sola vez, y volver a borrador la anula', async () => {
  const c = await invitar()
  await c.unirse(1)
  const otro = join(t.carpeta, 'intruso.json')
  const intruso = (n: number) => sumarse({ archivo: otro, servidor: 'http://x', invitacion: c.invitaciones[n - 1]!.invitacion, pedir: t.pedir, aceptar: async () => true })
  await expect(intruso(1)).rejects.toThrow('ya se usó')
  await t.bdV.transaccion((q) => volverABorrador(q, c.id))
  await expect(intruso(2)).rejects.toThrow('anulada')
  await expect(c.avanzar(1)).rejects.toThrow('inválida')
})

it('si se corta la conexión al sumarse, se puede repetir con la misma clave', async () => {
  const c = await invitar()
  const corte: Pedir = async (ruta, ficha, cuerpo) => {
    const r = await t.pedir(ruta, ficha, cuerpo)
    if (ruta === 'custodio/inscripcion') throw new Error('corte') // Llegó, pero la respuesta se perdió.
    return r
  }
  await expect(c.unirse(1, corte)).rejects.toThrow('corte')
  await expect(abrirHerramienta(c.archivo(1), t.pedir)).rejects.toThrow('Falta terminar')
  expect(await c.unirse(1)).toBe(true)
  expect((await c.avanzar(1)).paso).toBe('faltan-aportes')
})
