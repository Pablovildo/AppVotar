import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { crearAlta } from '../src/admin/servicio.ts'
import { inscribirSimulado, simularCustodios } from '../src/consulta-demo.ts'
import { motivoDeRechazo } from '../src/identidad/servicio.ts'
import { firmarPermiso } from '../src/permisos.ts'
import { cerrarVencidas } from '../src/votacion/escrutinio.ts'
import { preparar } from './ayuda.ts'

let t: Awaited<ReturnType<typeof preparar>>
let ana: Awaited<ReturnType<typeof t.comoAdmin>>
beforeAll(async () => {
  t = await preparar()
  ana = await t.comoAdmin('Ana')
}, 60_000)
afterAll(() => t.cerrar())

const hora = (h: number) => new Date(Date.now() + h * 3600_000).toISOString()
const formulario = {
  titulo: ' Plan de obras ', descripcion: 'Texto', organizador: 'Junta',
  preguntas: [{ texto: '¿Qué va primero?', opciones: ['Cloacas', 'Asfalto'] }, { texto: '¿Cuándo?', opciones: ['Ya', 'Después'] }],
  ordenAleatorio: true, abre: hora(-1), cierra: hora(24), requisitos: { edadMinima: 16, lugares: [{ provincia: 'Salta', ciudad: '' }] },
  desagregacion: { dimensiones: ['edad', 'sexo'], minimo: 50 }, tamanioBloque: 60, nombresCustodios: ['Uno', 'Dos', 'Tres'], umbral: 2, avales: 3,
}
const publicar = async (cambios: Partial<typeof formulario> = {}) => {
  const { id } = (await ana('POST', 'consultas', { ...formulario, ...cambios })).datos
  const enlaces = (await ana('POST', `consultas/${id}/claves`)).datos as { numero: number; nombre: string; enlace: string }[]
  const archivos = enlaces.map((e) => t.archivoCustodio(id, e.numero))
  for (const [i, e] of enlaces.entries())
    await inscribirSimulado(t.pedir, archivos[i]!, { ...e, invitacion: e.enlace.split('#custodio=')[1]! })
  expect(await simularCustodios(t.pedir, archivos)).toBe(true)
  expect((await ana('POST', `consultas/${id}/publicar`)).estado).toBe(200)
  return { id, consulta: (await t.get(`votacion/consultas/${id}`)).consulta }
}
const votar = async (consulta: any, elecciones: Record<string, string>, s = 'persona') => t.post('votacion/votos', {
  permiso: await firmarPermiso(t.firma.privateKey, { consulta: consulta.config.id, seudonimo: s }), ...(await t.emitir(consulta, s, elecciones)),
})

it('sin sesión no se puede nada', async () => {
  for (const [method, url] of [['GET', 'consultas'], ['GET', 'consultas/x'], ['POST', 'consultas'], ['PUT', 'consultas/x'], ['DELETE', 'consultas/terreno-estacion'],
    ['POST', 'consultas/x/claves'], ['POST', 'consultas/x/borrador'], ['POST', 'consultas/x/publicar'], ['POST', 'consultas/terreno-estacion/cancelar'],
    ['POST', 'altas'], ['GET', 'auditoria']] as const) {
    const payload = url.endsWith('cancelar') ? { motivo: 'x' } : method === 'PUT' || url === 'consultas' && method === 'POST' ? formulario : undefined
    const r = await t.app.inject({ method, url: `/api/admin/${url}`, ...(payload && { payload }) })
    expect([method, url, r.statusCode]).toEqual([method, url, 401])
  }
})

it('crea, edita, publica y recibe votos de varias preguntas', async () => {
  const { id } = (await ana('POST', 'consultas', formulario)).datos
  expect((await t.app.inject({ url: `/api/votacion/consultas/${id}` })).statusCode).toBe(404) // un borrador no es público
  expect((await ana('PUT', `consultas/${id}`, { ...formulario, titulo: 'Otro' })).estado).toBe(200)
  expect((await ana('POST', `consultas/${id}/publicar`)).estado).toBe(409)
  await ana('POST', `consultas/${id}/claves`)
  expect((await ana('PUT', `consultas/${id}`, formulario)).estado).toBe(409) // ya está fija
  expect((await ana('POST', `consultas/${id}/publicar`)).datos.mensaje).toContain('faltan custodios')
  await ana('POST', `consultas/${id}/borrador`)
  expect((await ana('DELETE', `consultas/${id}`)).estado).toBe(200)

  const { consulta } = await publicar()
  expect(consulta.config).toMatchObject({ titulo: 'Plan de obras', tamanioBloque: 60, desagregacion: { dimensiones: ['sexo', 'edad'], minimo: 50 }, ordenAleatorio: true })
  expect(consulta.config.preguntas[1].opciones).toEqual(['Ya', 'Después', 'Voto en blanco'])
  expect((await votar(consulta, { p1: 'Asfalto', p2: 'Voto en blanco' })).estado).toBe(200)
  expect((await ana('PUT', `consultas/${consulta.config.id}`, formulario)).estado).toBe(409)
  expect((await ana('DELETE', `consultas/${consulta.config.id}`)).estado).toBe(409)
}, 60_000)

it.each([
  ['bloques de menos de 50', { tamanioBloque: 49 }], ['umbral sin mayoría', { nombresCustodios: ['a', 'b', 'c', 'd'], umbral: 2 }], ['menos firmas que el umbral', { avales: 1 }],
  ['menos de 16 años', { requisitos: { edadMinima: 15, lugares: [] } }], ['cierre antes de la apertura', { cierra: hora(-2) }],
  ['grupos de menos de 50', { desagregacion: { dimensiones: ['sexo'], minimo: 49 } }],
  ['opciones repetidas', { preguntas: [{ texto: 'x', opciones: ['Sí', 'Sí '] }] }],
])('rechaza %s', async (_caso, cambio) => {
  expect((await ana('POST', 'consultas', { ...formulario, ...cambio })).estado).toBe(422)
})

it('respeta las fechas y cierra sola', async () => {
  const { id, consulta } = await publicar({ abre: hora(1) })
  const elecciones = { p1: 'Asfalto', p2: 'Ya' }
  expect((await votar(consulta, elecciones)).datos.mensaje).toContain('todavía no abrió')
  await t.bdV.consultar(`UPDATE consultas SET abre = now() - interval '2 hours', cierra = now() - interval '1 hour' WHERE id = $1`, [id])
  expect((await votar(consulta, elecciones)).datos.mensaje).toContain('ya no recibe')
  expect((await t.get(`votacion/consultas/${id}`)).fase).toBe('cerrando')
  await Promise.all([cerrarVencidas(t.bdV), cerrarVencidas(t.bdV)])
  expect((await t.get(`votacion/consultas/${id}`)).fase).toBe('cerrada')
}, 60_000)

it('al cancelar no entran votos y los custodios no abren nada más', async () => {
  const { id, consulta } = await publicar()
  expect((await ana('POST', `consultas/${id}/cancelar`, { motivo: 'Error en el texto' })).estado).toBe(200)
  expect((await votar(consulta, { p1: 'Asfalto', p2: 'Ya' })).estado).toBe(409)
  expect(await t.get(`votacion/consultas/${id}/resultados`)).toMatchObject({ fase: 'cancelada', motivo: 'Error en el texto' })
  expect((await ana('POST', `consultas/${id}/cancelar`, { motivo: 'otra vez' })).estado).toBe(409)
}, 60_000)

it('aplica la edad y el lugar de cada consulta', async () => {
  const { id } = await publicar()
  const pedir = async (dni: string) => t.post('identidad/permiso', { consulta: id }, (await t.alta(dni)).sesion)
  const r = await Promise.all(Array.from({ length: 7 }, (_, i) => pedir(String(99300010 + i))))
  expect(r.filter((x) => x.estado === 200)).toHaveLength(1) // el simulador reparte 7 ciudades, una en Salta
  expect(r.find((x) => x.estado !== 200)!.datos).toMatchObject({ codigo: 'no-habilitado', mensaje: expect.stringContaining('Salta') })
}, 60_000)

it('compara lugares sin importar tildes ni mayúsculas, y la provincia junto a la ciudad', () => {
  const p = { nacimiento: '1990-01-01', ciudad: 'CORDOBA', provincia: 'Córdoba' }
  const en = (provincia: string, ciudad: string) => motivoDeRechazo({ edadMinima: 18, lugares: [{ provincia, ciudad }] }, p)
  expect(en('cordoba', 'Córdoba')).toBeNull()
  expect(en('Córdoba', '')).toBeNull()
  expect(en('Salta', 'Córdoba')).toContain('Salta')
})

describe('auditoría y altas', () => {
  it('registra cada acción y detecta cambios', async () => {
    const antes = (await ana('GET', 'auditoria')).datos
    expect(antes.integra).toBe(true)
    expect(antes.entradas.map((e: any) => e.accion)).toEqual(expect.arrayContaining(['Publicar', 'Cancelar', 'Invitar custodios']))
    await Promise.all(Array.from({ length: 5 }, () => ana('POST', 'altas')))
    expect((await ana('GET', 'auditoria')).datos.integra).toBe(true)
    await t.bdV.consultar(`UPDATE auditoria SET quien = 'Otro' WHERE n = 2`)
    expect((await ana('GET', 'auditoria')).datos.integra).toBe(false)
  })

  it('una acción rechazada no queda registrada', async () => {
    const n = (await ana('GET', 'auditoria')).datos.entradas.length
    await ana('POST', 'consultas/terreno-estacion/publicar')
    expect((await ana('GET', 'auditoria')).datos.entradas).toHaveLength(n)
  })

  it('exige un enlace de alta vigente y una passkey verdadera', async () => {
    expect((await t.post('admin/alta/opciones', { alta: 'inventada', nombre: 'Eva' })).estado).toBe(410)
    const alta = (await crearAlta(t.bdV, 'http://localhost:8080')).split('=')[1]!
    const o = await t.post('admin/alta/opciones', { alta, nombre: 'Eva' })
    expect(o.estado).toBe(200)
    const falsa = { desafio: o.datos.desafio, respuesta: { id: 'x', rawId: 'x', type: 'public-key', response: {}, clientExtensionResults: {} } }
    expect((await t.post('admin/alta', falsa)).estado).toBe(401)
    expect((await t.post('admin/alta', falsa)).estado).toBe(410) // el desafío no se reutiliza
    const i = await t.post('admin/ingreso/opciones')
    expect((await t.post('admin/ingreso', { ...falsa, desafio: i.datos.desafio })).estado).toBe(401)
  })
})
