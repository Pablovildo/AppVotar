import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { preparar } from './ayuda.ts'

let t: Awaited<ReturnType<typeof preparar>>
beforeAll(async () => { t = await preparar() }, 60_000)
afterAll(() => t.cerrar())

describe('validación de identidad', () => {
  it.each([['99123400', 'selfie'], ['99123401', 'vigente'], ['30123456', 'de prueba']])('rechaza el DNI %s', async (dni, motivo) => {
    const r = await t.post('identidad/verificacion', { dni })
    expect(r.estado).toBe(422)
    expect(r.datos.mensaje).toContain(motivo)
  })

  it('no guarda el DNI ni el nombre', async () => {
    const { verificacion } = await t.alta('99123410')
    const todo = JSON.stringify([await t.bdI.consultar('SELECT * FROM cuentas'), await t.bdI.consultar('SELECT * FROM tramites')])
    expect(todo.replaceAll('99123410@ejemplo.test', '')).not.toContain('99123410')
    expect(todo).not.toContain(verificacion.nombre)
  })
})

describe('cuenta', () => {
  it('entra con contraseña y código, y usa una cookie protegida', async () => {
    await t.alta('99123411')
    const i = await t.post('identidad/ingreso', { email: ' 99123411@Ejemplo.test ', clave: 'una clave larga' })
    expect(i.sesion).toBe('') // la contraseña sola no alcanza
    const fin = await t.post('identidad/codigo', { ficha: i.datos.ficha, codigo: i.datos.emailSimulado.codigo })
    expect(fin.estado).toBe(200)
    expect(String(fin.cookie)).toMatch(/HttpOnly.*Secure.*SameSite=Strict/)
    const reuso = await t.post('identidad/codigo', { ficha: i.datos.ficha, codigo: i.datos.emailSimulado.codigo })
    expect(reuso.estado).toBe(410)
  })

  it('responde igual si el email no existe o la contraseña está mal', async () => {
    const a = await t.post('identidad/ingreso', { email: 'nadie@ejemplo.test', clave: 'x' })
    const b = await t.post('identidad/ingreso', { email: '99123411@ejemplo.test', clave: 'x' })
    expect([a.estado, a.datos]).toEqual([b.estado, b.datos])
    expect(a.estado).toBe(401)
  })

  it('anula el código después de 5 intentos, aun simultáneos', async () => {
    const i = await t.post('identidad/ingreso', { email: '99123411@ejemplo.test', clave: 'una clave larga' })
    const bueno = i.datos.emailSimulado.codigo as string
    const malo = bueno === '000000' ? '000001' : '000000'
    const r = await Promise.all(Array.from({ length: 8 }, () => t.post('identidad/codigo', { ficha: i.datos.ficha, codigo: malo })))
    expect(r.filter((x) => x.estado === 422)).toHaveLength(5)
    expect((await t.post('identidad/codigo', { ficha: i.datos.ficha, codigo: bueno })).estado).toBe(410)
  })

  it('un código correcto usado dos veces a la vez abre una sola sesión', async () => {
    const i = await t.post('identidad/ingreso', { email: '99123411@ejemplo.test', clave: 'una clave larga' })
    const cuerpo = { ficha: i.datos.ficha, codigo: i.datos.emailSimulado.codigo }
    const r = await Promise.all([t.post('identidad/codigo', cuerpo), t.post('identidad/codigo', cuerpo)])
    expect(r.map((x) => x.estado).sort()).toEqual([200, 410])
  })

  it('frena los intentos repetidos sobre un email', async () => {
    let ultimo = 0
    for (let i = 0; i < 11; i++) ultimo = (await t.post('identidad/ingreso', { email: 'blanco@ejemplo.test', clave: 'x' })).estado
    expect(ultimo).toBe(429)
  })

  it('recupera la cuenta con una nueva validación, sin crear otra ni otro seudónimo', async () => {
    const vieja = await t.alta('99123412')
    const antes = await t.permiso(vieja.sesion)
    const nueva = await t.alta('99123412', 'nuevo@ejemplo.test', 'otra clave larga')
    expect(nueva.verificacion.yaTeniaCuenta).toBe(true)
    expect((await t.permiso(nueva.sesion)).seudonimo).toBe(antes.seudonimo)
    expect((await t.post('identidad/permiso', { consulta: 'x' }, vieja.sesion)).estado).toBe(401)
    expect((await t.post('identidad/ingreso', { email: '99123412@ejemplo.test', clave: 'una clave larga' })).estado).toBe(401)
  })

  it('no permite usar el email de otra persona', async () => {
    const r = await t.alta('99123413', '99123411@ejemplo.test')
    expect(r.estado).toBe(409)
    expect(r.sesion).toBe('')
  })

  it('al salir, la sesión deja de servir', async () => {
    const { sesion } = await t.alta('99123414')
    await t.post('identidad/salir', {}, sesion)
    expect((await t.post('identidad/permiso', { consulta: 'x' }, sesion)).estado).toBe(401)
  })

  it('no habilita a menores', async () => {
    const { sesion } = await t.alta('99123402')
    const r = await t.post('identidad/permiso', { consulta: t.consulta.config.id }, sesion)
    expect([r.estado, r.datos.codigo]).toEqual([403, 'no-habilitado'])
  })
})

it('limita la cantidad de pedidos', async () => {
  const chico = await preparar(3)
  const r = []
  for (let i = 0; i < 4; i++) r.push((await chico.post('identidad/verificacion', { dni: '99123400' })).estado)
  expect(r).toEqual([422, 422, 422, 429])
  await chico.cerrar()
}, 60_000)
