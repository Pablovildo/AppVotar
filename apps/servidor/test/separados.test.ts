// Identidad y votación en dos servidores que solo se conocen por la red.
import { congelarConsulta, codigoDePersona, generarAporte, verificarRegistro, type Consulta } from '@appvotar/cripto'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { crearAppIdentidad, crearAppVotacion } from '../src/app.ts'
import { abrirBd, type Bd } from '../src/bd.ts'
import { configDemo } from '../src/consulta-demo.ts'
import { claveDelOtro, clienteDeIdentidad, firmarPedido, lectorDeConsultas, leerPedido } from '../src/entre-servicios.ts'
import { borrarHabilitados } from '../src/identidad/servicio.ts'
import { Simulador } from '../src/identidad/verificador.ts'
import { clavePublicaHex, leerPermiso } from '../src/permisos.ts'
import { prepararVotacion } from '../src/votacion/consultas.ts'
import { traerRegistros } from '../src/votacion/tablas.ts'

const HORA = 3600_000
const claves = () => generateKeyPairSync('ed25519')
let bdI: Bd, bdV: Bd, carpeta: string, consulta: Consulta, votacion: Server, direccionV: string, origenI: string
let identidad: Awaited<ReturnType<typeof crearAppIdentidad>>
/** Lo que responde el servidor de votación cuando identidad le pregunta por una consulta. */
let publicada: unknown
const kI = claves(), kV = claves()
const ORIGEN_WEB = 'https://votar.prueba.test'

const congelar = async (cambios: Partial<Consulta['config']> = {}) => {
  const config = { ...configDemo(clavePublicaHex(kI.publicKey)), cierra: new Date(Date.now() + HORA).toISOString(), desagregacion: { dimensiones: ['sexo' as const], minimo: 50 }, ...cambios }
  const aportes = await Promise.all(config.nombresCustodios.map((_, i) => generarAporte(config.id, i + 1, config.custodios, config.umbral)))
  return congelarConsulta(config, aportes.map((a) => a.aporte))
}

beforeAll(async () => {
  carpeta = mkdtempSync(join(tmpdir(), 'appvotar-'))
  ;[bdI, bdV] = await Promise.all([abrirBd(), abrirBd()])
  await prepararVotacion(bdV)
  consulta = await congelar()
  publicada = consulta
  votacion = createServer((pedido, r) => {
    const es = pedido.url === `/api/votacion/consultas/${consulta.config.id}` && publicada
    r.writeHead(es ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(es ? { consulta: publicada, fase: 'abierta' } : {}))
  })
  await new Promise<void>((listo) => votacion.listen(0, '127.0.0.1', listo))
  direccionV = `http://127.0.0.1:${(votacion.address() as AddressInfo).port}`
  identidad = await crearAppIdentidad({
    origenWeb: ORIGEN_WEB,
    identidad: {
      bd: bdI, verificador: new Simulador(), claveDni: randomBytes(32), claveSeudonimos: randomBytes(32), claveFirma: kI.privateKey,
      enviarCodigo: async () => {}, mostrarCodigo: true, cookieSegura: true, maximoPorMinuto: 10_000,
      leerConsulta: lectorDeConsultas(bdI, direccionV, clavePublicaHex(kI.publicKey)),
      leerPedido: (permiso) => leerPedido(kV.publicKey, permiso),
    },
  })
  origenI = await identidad.listen({ port: 0, host: '127.0.0.1' })
}, 60_000)
afterEach(() => void vi.useRealTimers())
afterAll(async () => {
  await identidad.close()
  votacion.close()
  await Promise.all([bdI.cerrar(), bdV.cerrar()])
  rmSync(carpeta, { recursive: true, force: true })
})

const irA = (momento: number) => vi.useFakeTimers({ toFake: ['Date'], now: momento })
const alCierre = (despues: number) => irA(Date.parse(consulta.config.cierra) + despues)
const post = async (url: string, payload: object, sesion?: string) => {
  const r = await identidad.inject({ method: 'POST', url: `/api/identidad/${url}`, payload, ...(sesion && { cookies: { sesion } }) })
  return { estado: r.statusCode, datos: r.json(), sesion: r.cookies.find((c) => c.name === 'sesion')?.value ?? '' }
}
const entrar = async (dni: string) => {
  const { ficha } = (await post('verificacion', { dni })).datos
  const c = await post('cuenta', { ficha, email: `${dni}@ejemplo.test`, clave: 'una clave larga' })
  return (await post('codigo', { ficha, codigo: c.datos.emailSimulado.codigo })).sesion
}
const registro = async () => (await identidad.inject(`/api/identidad/registro/${consulta.config.id}`))
const id = () => consulta.config.id
const publicaDeVotante = 'ab'.repeat(32)

describe('identidad en su propio servidor', () => {
  let sesion: string, seudonimo: string
  it('no confía en lo que le muestra votación', async () => {
    sesion = await entrar('99123410')
    publicada = { ...consulta, config: { ...consulta.config, requisitos: { edadMinima: 16, lugares: [] }, titulo: 'Cambiada' } }
    expect((await post('permiso', { consulta: id() }, sesion)).estado).toBe(500)
    publicada = await congelar({ id: id(), habilita: clavePublicaHex(claves().publicKey) })
    expect((await post('permiso', { consulta: id() }, sesion)).estado).toBe(500)
    publicada = null
    expect((await post('permiso', { consulta: id() }, sesion)).estado).toBe(404)
    publicada = consulta
    expect((await post('permiso', { consulta: id() }, sesion)).estado).toBe(200)
  })

  it('se queda con la primera versión de la consulta, aunque se reinicie', async () => {
    publicada = await congelar({ id: id(), cierra: new Date(Date.now() + 90 * 24 * HORA).toISOString() })
    const otro = lectorDeConsultas(bdI, direccionV, clavePublicaHex(kI.publicKey))
    expect((await otro(id()))!.consulta.huella).toBe(consulta.huella)
    publicada = consulta
  })

  it('anota a quien habilita, una sola vez, y no a quien solo mira', async () => {
    expect(await bdI.consultar('SELECT * FROM habilitados')).toHaveLength(0)
    const [a, b] = [await post('permiso', { consulta: id(), clave: publicaDeVotante }, sesion), await post('permiso', { consulta: id(), clave: 'cd'.repeat(32) }, sesion)]
    seudonimo = a.datos.seudonimo
    expect(b.datos.seudonimo).toBe(seudonimo)
    expect(await leerPermiso(kI.publicKey, a.datos.permiso)).toEqual({ consulta: id(), seudonimo })
    expect(await bdI.consultar('SELECT * FROM habilitados')).toEqual([{ consulta_id: id(), seudonimo, mezclado: false }])
  })

  it('no dice cuánta gente está votando hasta que cierra, y después no habilita a nadie más', async () => {
    expect((await registro()).statusCode).toBe(404)
    alCierre(1000)
    const nueva = await entrar('99123411')
    expect(await post('permiso', { consulta: id(), clave: publicaDeVotante }, nueva)).toMatchObject({ estado: 409, datos: { codigo: 'cerrada' } })
    expect((await registro()).statusCode).toBe(404) // Todavía puede haber un pedido en curso.
    alCierre(61_000)
    const r = (await registro()).json()
    verificarRegistro(consulta, r)
    expect(r.personas).toEqual([codigoDePersona(consulta.huella, seudonimo)])
    expect(JSON.stringify(r)).not.toContain(seudonimo)
  })

  it('entrega los grupos solo a votación, solo después del cierre', async () => {
    const pedir = async (cuerpo: object, permiso: string) =>
      (await identidad.inject({ method: 'POST', url: '/api/identidad/grupos', payload: cuerpo, headers: { authorization: `Bearer ${permiso}` } })).statusCode
    const cuerpo = { consulta: id(), seudonimos: [seudonimo] }
    expect(await pedir(cuerpo, await firmarPedido(kV.privateKey, cuerpo))).toBe(409)
    alCierre(61_000)
    expect(await pedir(cuerpo, 'nada')).toBe(401)
    expect(await pedir(cuerpo, await firmarPedido(claves().privateKey, cuerpo))).toBe(401)
    expect(await pedir(cuerpo, await firmarPedido(kV.privateKey, { ...cuerpo, seudonimos: [] }))).toBe(401)
    const viejo = await firmarPedido(kV.privateKey, cuerpo)
    alCierre(61_000 + 5 * 60_000)
    expect(await pedir(cuerpo, viejo)).toBe(401)
    // Un permiso para votar no sirve como pedido entre servicios.
    irA(Date.parse(consulta.config.cierra) - 1000)
    const { permiso } = (await post('permiso', { consulta: id() }, sesion)).datos
    expect(await pedir(cuerpo, permiso)).toBe(401)

    alCierre(61_000)
    const cliente = clienteDeIdentidad(origenI, kV.privateKey)
    await expect(cliente.pedirGrupos(consulta, [seudonimo, 'inventado'])).rejects.toThrow('respondió 500')
    expect(await cliente.pedirGrupos(consulta, [seudonimo])).toEqual([]) // Uno solo no forma un grupo.
    await expect(cliente.pedirGrupos(consulta, [])).rejects.toThrow('respondió 500') // Ya respondió por otra lista.
  })

  it('votación guarda el registro que firmó identidad, y rechaza otro', async () => {
    await bdV.consultar(
      `INSERT INTO consultas (id, config, datos, estado, abre, cierra) VALUES ($1, $2, $3, 'cerrada', now(), now())`, [id(), JSON.stringify(consulta.config), JSON.stringify(consulta)])
    const errores = vi.spyOn(console, 'error').mockImplementation(() => {})
    await traerRegistros(bdV, async () => ({ consulta: consulta.huella, personas: [], firma: '00'.repeat(64) }))
    expect(errores).toHaveBeenCalledOnce()
    errores.mockRestore()
    const { pedirRegistro } = clienteDeIdentidad(origenI, kV.privateKey)
    await traerRegistros(bdV, pedirRegistro) // Antes del cierre identidad no lo da: se intenta después.
    expect(await bdV.consultar('SELECT 1 FROM registros')).toHaveLength(0)
    alCierre(61_000)
    await traerRegistros(bdV, pedirRegistro)
    expect((await bdV.consultar('SELECT registro FROM registros'))[0]!.registro.personas).toHaveLength(1)
  })

  it('a los 30 días borra quiénes votaron, y no vuelve a firmar un registro', async () => {
    const quedan = async () => (await bdI.consultar('SELECT 1 FROM habilitados WHERE consulta_id = $1', [id()])).length
    expect(await quedan()).toBe(1)
    await borrarHabilitados(bdI)
    expect(await quedan()).toBe(1)
    const [{ consulta: guardada }] = await bdI.consultar('SELECT consulta FROM consultas_vistas WHERE id = $1', [id()]) as [{ consulta: Consulta }]
    const cierra = new Date(Date.now() - 31 * 24 * HORA).toISOString()
    await bdI.consultar('UPDATE consultas_vistas SET consulta = $2 WHERE id = $1', [id(), JSON.stringify({ ...guardada, config: { ...guardada.config, cierra } })])
    await borrarHabilitados(bdI)
    expect(await quedan()).toBe(0)
    alCierre(30 * 24 * HORA)
    expect((await registro()).statusCode).toBe(410)
  })

  it('solo la página de la votación puede usarla desde un navegador', async () => {
    const con = (origin: string, method: 'GET' | 'OPTIONS' = 'GET') => identidad.inject({ method, url: '/api/identidad/sesion', headers: { origin } })
    const propia = await con(ORIGEN_WEB)
    expect(propia.headers).toMatchObject({ 'access-control-allow-origin': ORIGEN_WEB, 'access-control-allow-credentials': 'true', vary: 'Origin' })
    expect((await con(ORIGEN_WEB, 'OPTIONS')).statusCode).toBe(204)
    for (const m of ['GET', 'OPTIONS'] as const) {
      const ajena = await con('https://otra.test', m)
      expect(ajena.statusCode).toBe(403)
      expect(ajena.headers['access-control-allow-origin']).toBeUndefined()
    }
  })

  it('no recibe votos ni tiene administración, y votación no tiene cuentas', async () => {
    for (const url of ['/api/votacion/consultas', '/api/admin/sesion']) expect((await identidad.inject(url)).statusCode).toBe(404)
    const otra = await abrirBd()
    const app = await crearAppVotacion({
      origenWeb: ORIGEN_WEB, admin: { bd: otra, origen: ORIGEN_WEB, cookieSegura: true },
      votacion: { bd: otra, clavePermisos: kI.publicKey, clavePropia: clavePublicaHex(kV.publicKey), ...clienteDeIdentidad(origenI, kV.privateKey) },
    })
    expect((await app.inject('/api/identidad/sesion')).statusCode).toBe(404)
    const r = await app.inject('/api/votacion/clave')
    expect(r.json()).toEqual({ publica: clavePublicaHex(kV.publicKey) })
    // La página está en otro servidor: acá no hay, y desde otra dirección no se puede usar.
    expect(await app.inject('/')).toMatchObject({ statusCode: 302, headers: { location: ORIGEN_WEB } })
    const desde = (origin: string) => app.inject({ method: 'OPTIONS', url: '/api/admin/consultas/x', headers: { origin } })
    expect((await desde(ORIGEN_WEB)).headers['access-control-allow-methods']).toContain('PUT')
    expect((await desde('https://otra.test')).statusCode).toBe(403)
    await app.close()
    await otra.cerrar()
  })

  it('la clave del otro servicio se pide una vez y no se cambia', async () => {
    const archivo = join(carpeta, 'identidad.json')
    const otro = claveDelOtro(archivo, 'identidad', origenI)
    expect(otro.guardada()).toBeNull()
    expect(clavePublicaHex(await otro.pedir())).toBe(clavePublicaHex(kI.publicKey))
    // Aunque la dirección pase a ser de otro, se sigue usando la primera.
    expect(clavePublicaHex(await claveDelOtro(archivo, 'identidad', direccionV).pedir())).toBe(clavePublicaHex(kI.publicKey))
    await expect(claveDelOtro(join(carpeta, 'x.json'), 'votacion', direccionV).pedir()).rejects.toThrow('no entregó su clave')
  })
})
