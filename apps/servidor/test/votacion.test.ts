import { comprobante, firmarVoto, nuevaClaveDeFirma } from '@appvotar/cripto'
import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { firmarPermiso } from '../src/permisos.ts'
import { armarBloques, cerrarConsulta } from '../src/votacion/escrutinio.ts'
import { preparar } from './ayuda.ts'

let t: Awaited<ReturnType<typeof preparar>>
beforeAll(async () => { t = await preparar() }, 60_000)
afterAll(() => t.cerrar())

const PLAZA = { destino: 'Una plaza' }
const emitir = async (seudonimo: string, eleccion = PLAZA) => ({
  permiso: await firmarPermiso(t.firma.privateKey, { consulta: t.consulta.config.id, seudonimo }),
  ...(await t.emitir(t.consulta, seudonimo, eleccion)),
})
const cantidad = async (s: string) => (await t.bdV.consultar('SELECT 1 FROM votos WHERE seudonimo = $1', [s])).length

it('vota de punta a punta y puede consultar su comprobante', async () => {
  const { sesion } = await t.alta('99200010')
  const p = await t.permiso(sesion)
  expect((await t.post('votacion/estado', { permiso: p.permiso })).datos).toEqual({ comprobante: null })
  const firmado = await t.emitir(t.consulta, p.seudonimo, PLAZA)
  const r = await t.post('votacion/votos', { permiso: p.permiso, ...firmado })
  expect(r).toMatchObject({ estado: 200, datos: { comprobante: comprobante(firmado.voto) } })
  expect((await t.post('votacion/estado', { permiso: p.permiso })).datos).toEqual(r.datos)
})

it('registra un solo voto con pedidos simultáneos distintos', async () => {
  const votos = await Promise.all([PLAZA, { destino: 'Una biblioteca' }, PLAZA, PLAZA].map((e) => emitir('simultaneo', e)))
  const r = await Promise.all(votos.map((v) => t.post('votacion/votos', v)))
  expect(r.map((x) => x.estado).sort()).toEqual([200, 409, 409, 409])
  expect(await cantidad('simultaneo')).toBe(1)
})

it('reenviar el mismo voto es seguro', async () => {
  const v = await emitir('reintento')
  const r = await Promise.all([t.post('votacion/votos', v), t.post('votacion/votos', v)])
  expect(r.map((x) => x.estado)).toEqual([200, 200])
  expect((await t.post('votacion/votos', v)).datos).toEqual(r[0]!.datos)
  expect(await cantidad('reintento')).toBe(1)
})

it('rechaza permisos falsos o ajenos', async () => {
  const v = await emitir('ana')
  const falso = await firmarPermiso(generateKeyPairSync('ed25519').privateKey, { consulta: t.consulta.config.id, seudonimo: 'ana' })
  expect((await t.post('votacion/votos', { ...v, permiso: falso })).estado).toBe(401)
  expect((await t.post('votacion/votos', { ...v, permiso: (await emitir('beto')).permiso })).estado).toBe(422)
  expect(await cantidad('ana')).toBe(0)
})

it('con el permiso solo no alcanza: el voto lleva la firma de quien vota', async () => {
  const v = await emitir('caro')
  const ajena = firmarVoto(t.consulta, v.voto, nuevaClaveDeFirma(), v.credencial.habilitacion)
  expect((await t.post('votacion/votos', { ...v, ...ajena })).estado).toBe(422)
  expect((await t.post('votacion/votos', { permiso: v.permiso, voto: v.voto })).estado).toBe(400)
  expect(await cantidad('caro')).toBe(0)
})

it('rechaza un voto dañado o con datos de más', async () => {
  const v = await emitir('extra')
  const conOpcion = { ...v, voto: { ...v.voto, opcion: 'Una plaza' } }
  expect((await t.post('votacion/votos', conOpcion)).estado).toBe(400)
  const roto = structuredClone(v) as any
  roto.voto.respuestas[0].opciones.reverse()
  expect((await t.post('votacion/votos', roto)).estado).toBe(422)
  expect(await cantidad('extra')).toBe(0)
})

it('no guarda la opción, el email ni la hora junto al voto', async () => {
  const columnas = await t.bdV.consultar(`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'votos'`)
  expect(columnas.map((x) => x.c).sort()).toEqual(['bloque', 'comprobante', 'consulta_id', 'credencial', 'seudonimo', 'voto'])
  const todo = JSON.stringify(await t.bdV.consultar('SELECT * FROM votos'), (_k, v) => (typeof v === 'bigint' ? String(v) : v))
  for (const dato of ['Una plaza', 'Una biblioteca', 'blanco', '@']) expect(todo).not.toContain(dato)
})

it('publica comprobantes por bloque, ordenados, y todos al cierre', async () => {
  const listar = async () => (await t.get(`votacion/consultas/${t.consulta.config.id}/comprobantes`)).pendientes as string[]
  // Para probar cantidades alcanza con filas de relleno.
  const rellenar = async (total: number) => {
    const [{ n }] = await t.bdV.consultar('SELECT count(*)::int AS n FROM votos') as [{ n: number }]
    for (let i = n; i < total; i++)
      await t.bdV.consultar(`INSERT INTO votos (consulta_id, seudonimo, comprobante, voto) VALUES ($1, $2, $3, '{}')`,
        [t.consulta.config.id, `relleno-${i}`, `R${(i * 37) % 1000}`])
    await armarBloques(t.bdV, t.consulta)
  }
  await rellenar(99)
  expect(await listar()).toHaveLength(0)
  await rellenar(107)
  const parcial = await listar()
  expect(parcial).toHaveLength(50)
  expect(parcial).toEqual([...parcial].sort())
  // Quien vio llegar los votos no sabe cuáles entraron: no son los primeros 50.
  const primeros = (await t.bdV.consultar('SELECT comprobante FROM votos WHERE bloque IS NULL')).map((f) => f.comprobante as string)
  expect(primeros.some((c) => !c.startsWith('R') || Number(c.slice(1)) * 973 % 1000 < 50)).toBe(true)

  await cerrarConsulta(t.bdV, t.consulta)
  expect(await listar()).toHaveLength(107)
  const tarde = await t.post('votacion/votos', await emitir('tarde'))
  expect([tarde.estado, tarde.datos.codigo]).toEqual([409, 'cerrada'])
})
