import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { crearApp } from '../src/app.ts'
import { abrirBd, type Bd } from '../src/bd.ts'
import { crearInvitaciones } from '../src/identidad/invitaciones.ts'
import { Simulador } from '../src/identidad/verificador.ts'

describe('ensayo con invitación', () => {
  let app: Awaited<ReturnType<typeof crearApp>>
  let bases: Bd[]
  let fichas: string[]
  beforeAll(async () => {
    bases = [await abrirBd(), await abrirBd()]
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    app = await crearApp({
      proxies: 1, ocultarDeBuscadores: true,
      identidad: {
        bd: bases[0]!, verificador: new Simulador(), claveDni: randomBytes(32), claveSeudonimos: randomBytes(32), claveFirma: privateKey,
        enviarCodigo: async () => {}, mostrarCodigo: true, cookieSegura: true, soloInvitados: true, maximoPorMinuto: 20,
      },
      votacion: { bd: bases[1]!, clavePermisos: publicKey },
      admin: { bd: bases[1]!, origen: 'https://ensayo.test', cookieSegura: true },
    })
    fichas = await crearInvitaciones(bases[0]!, 40)
  })
  afterAll(async () => {
    await app.close()
    await Promise.all(bases.map((b) => b.cerrar()))
  })
  let ip = 0
  const post = (url: string, payload: object, deIp = `10.0.0.${++ip}`) =>
    app.inject({ method: 'POST', url: `/api/identidad/${url}`, payload, headers: { 'x-forwarded-for': deIp } })

  it('da siempre la misma persona inventada y llega a crear la cuenta', async () => {
    const invitacion = fichas[0]!
    const a = (await post('invitacion', { invitacion })).json()
    expect(a.dni).toMatch(/^99\d{6}$/)
    expect((await post('invitacion', { invitacion })).json()).toEqual(a)
    const v = await post('verificacion', { invitacion })
    expect(v.statusCode).toBe(200)
    const { ficha } = v.json()
    // Un email propio se rechaza y no queda guardado.
    expect((await post('cuenta', { ficha, email: 'persona@correo.example', clave: 'una clave larga' })).statusCode).toBe(422)
    expect(JSON.stringify(await bases[0]!.consultar('SELECT * FROM tramites'))).not.toContain('correo.example')
    // Tampoco se puede ocupar el email de otra invitación.
    const otro = (await post('invitacion', { invitacion: fichas[1]! })).json().email
    expect((await post('cuenta', { ficha, email: otro, clave: 'una clave larga' })).statusCode).toBe(422)
    const c = await post('cuenta', { ficha, email: a.email, clave: 'una clave larga' })
    expect((await post('codigo', { ficha, codigo: c.json().emailSimulado.codigo })).statusCode).toBe(200)
  })

  it('no acepta un DNI escrito a mano ni una invitación inventada', async () => {
    expect((await post('verificacion', { dni: '99123410' })).statusCode).toBe(400)
    expect((await post('verificacion', { invitacion: 'x'.repeat(24) })).statusCode).toBe(404)
  })

  it('reparte personas distintas, habilitadas y mitad F y mitad M', async () => {
    const dnis = (await bases[0]!.consultar('SELECT dni FROM invitaciones')).map((f) => f.dni as string)
    expect(new Set(dnis).size).toBe(40)
    const personas = await Promise.all(dnis.map((d) => new Simulador().verificar(d)))
    expect(personas.every((p) => p.ok)).toBe(true)
    expect(personas.filter((p) => p.ok && p.persona.sexo === 'F')).toHaveLength(20)
    // En la base queda la huella del enlace, no el enlace.
    expect(JSON.stringify(await bases[0]!.consultar('SELECT * FROM invitaciones'))).not.toContain(fichas[1])
  })

  it('detrás de un proxy, el límite es por persona y no se esquiva inventando la dirección', async () => {
    const intentar = async (ips: (i: number) => string) => {
      const r = []
      for (let i = 0; i < 25; i++) r.push((await post('verificacion', { invitacion: 'x'.repeat(24) }, ips(i))).statusCode)
      return r.filter((c) => c === 429).length
    }
    expect(await intentar((i) => `10.1.0.${i}`)).toBe(0)
    expect(await intentar(() => '10.2.0.1')).toBe(5)
    expect(await intentar((i) => `1.1.1.${i}, 10.3.0.1`)).toBe(5) // Lo que agrega el cliente no cuenta.
  })

  it('no tiene panel y pide a los buscadores que no la muestren', async () => {
    expect((await app.inject('/api/admin/demo/')).statusCode).toBe(404)
    expect((await app.inject('/api/votacion/consultas')).headers['x-robots-tag']).toBe('noindex')
  })
})
