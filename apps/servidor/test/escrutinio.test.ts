import { cifrarVoto, type Voto } from '@appvotar/cripto'
import { abrirHerramienta, type Pedir } from '@appvotar/custodio'
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { armarBloques, cerrarConsulta } from '../src/votacion/escrutinio.ts'
import { guardarVoto } from '../src/votacion/servicio.ts'
import { preparar } from './ayuda.ts'

const OPCIONES = ['Una plaza', 'Una biblioteca', 'Una plaza', 'Voto en blanco']
const totales = (r: any) => Object.fromEntries(r.preguntas[0].opciones.map((o: any) => [o.nombre, o.votos]))
const esperado = (n: number) => {
  const t: Record<string, number> = { 'Una plaza': 0, 'Una biblioteca': 0, 'Un centro deportivo': 0, 'Voto en blanco': 0 }
  for (let i = 0; i < n; i++) t[OPCIONES[i % 4]!]!++
  return t
}

describe('con votos reales', () => {
  let t: Awaited<ReturnType<typeof preparar>>
  let pedir: Pedir
  beforeAll(async () => {
    t = await preparar()
    pedir = async (ruta, ficha, cuerpo) => {
      const r = await t.app.inject({
        method: cuerpo ? 'POST' : 'GET', url: `/api/votacion/${ruta}`,
        headers: { authorization: `Bearer ${ficha}` }, ...(cuerpo && { payload: cuerpo }),
      })
      if (r.statusCode !== 200) throw new Error(r.json().mensaje)
      return r.json()
    }
  }, 60_000)
  afterAll(() => t.cerrar())
  const resultados = () => t.get(`votacion/consultas/${t.consulta.config.id}/resultados`)
  const votar = async (desde: number, hasta: number) => {
    for (let i = desde; i < hasta; i++)
      expect(await guardarVoto(t.bdV, t.consulta, `s${i}`, await cifrarVoto(t.consulta, `s${i}`, { destino: OPCIONES[i % 4]! }))).toBe(true)
  }
  const herramienta = (n: number) => abrirHerramienta(t.archivoCustodio('', n), pedir)
  const abrirTodo = async (n: number) => {
    const h = await herramienta(n)
    try {
      const r = []
      for (const b of await h.pendientes()) r.push(await h.abrir(b))
      return r
    } finally {
      h.cerrar()
    }
  }

  it('99 votos no muestran nada, 100 muestran 50 y el cierre con 107 los muestra todos', async () => {
    await votar(0, 99)
    expect(await resultados()).toMatchObject({ contados: 0, enEspera: 0 })
    await votar(99, 100)
    expect(await resultados()).toMatchObject({ contados: 0, enEspera: 50 })

    expect(await abrirTodo(1)).toEqual([false]) // uno solo no alcanza
    expect(await resultados()).toMatchObject({ contados: 0, enEspera: 50 })
    expect(await abrirTodo(3)).toEqual([true])
    const parcial = await resultados()
    expect(parcial).toMatchObject({ contados: 50, enEspera: 0, abierta: true })
    expect(totales(parcial)).toEqual(esperado(50))

    await votar(100, 107)
    // Mientras está abierta no se revela que hay votos esperando su bloque.
    expect(await resultados()).toEqual(parcial)
    await cerrarConsulta(t.bdV, t.consulta)
    await cerrarConsulta(t.bdV, t.consulta) // repetir el cierre no cambia nada
    expect(await resultados()).toMatchObject({ contados: 50, enEspera: 57, abierta: false })
    expect(await abrirTodo(2)).toEqual([false])
    expect(await abrirTodo(1)).toEqual([true])
    const final = await resultados()
    expect(final).toMatchObject({ contados: 107, enEspera: 0 })
    expect(totales(final)).toEqual(esperado(107))
  }, 120_000)

  it('el custodio recuerda entre ejecuciones y rechaza un bloque modificado', async () => {
    const tramposo: Pedir = async (ruta, ficha, cuerpo) => {
      if (ruta === 'custodio/bloques') return [{ numero: 1, cantidad: 51, entregado: false, abierto: false }]
      const uno = (await pedir('custodio/bloques/1', ficha)).votos as Voto[]
      return { votos: [...uno, (await pedir('custodio/bloques/2', ficha)).votos[0]] }
    }
    const h = await abrirHerramienta(t.archivoCustodio('', 1), tramposo)
    await expect(h.abrir((await h.pendientes())[0]!)).rejects.toThrow('ya se contó')
    await expect(herramienta(1)).rejects.toThrow('otra ventana')
    h.cerrar()
    ;(await herramienta(1)).cerrar()
  }, 60_000)

  it('exige la credencial correcta y rechaza partes falsas', async () => {
    await expect(pedir('custodio/bloques', 'falsa')).rejects.toThrow('inválida')
    const [uno] = t.credenciales
    const parte = (await t.bdV.consultar('SELECT parte FROM partes WHERE bloque = 1 AND custodio = 3'))[0]!.parte
    await expect(pedir('custodio/bloques/1', uno!.ficha, parte)).rejects.toThrow('no corresponde')
    await expect(pedir('custodio/bloques/1', uno!.ficha, { ...parte, custodio: 1 })).rejects.toThrow('no es válida')
    await expect(pedir('custodio/bloques/99', uno!.ficha)).rejects.toThrow('No encontramos')
  })
})

describe('armado de bloques', () => {
  let t: Awaited<ReturnType<typeof preparar>>
  beforeAll(async () => { t = await preparar() }, 60_000)
  afterAll(() => t.cerrar())

  it('no cambia un bloque armado aunque los votos lleguen todos juntos', async () => {
    const { id } = t.consulta.config
    const foto = new Map<string, number>()
    const mirar = async () => {
      for (const f of await t.bdV.consultar('SELECT seudonimo, bloque FROM votos WHERE bloque IS NOT NULL')) {
        const antes = foto.get(f.seudonimo)
        if (antes !== undefined) expect(f.bloque).toBe(antes)
        foto.set(f.seudonimo, f.bloque)
      }
    }
    const llegar = async () => {
      // Votos de relleno: acá importa la concurrencia, no el cifrado.
      await t.bdV.consultar(
        `INSERT INTO votos (consulta_id, seudonimo, comprobante, voto)
         SELECT id, $2, $3, '{}' FROM consultas WHERE id = $1 AND abierta FOR SHARE`,
        [id, randomBytes(8).toString('hex'), randomBytes(4).toString('hex')])
      await armarBloques(t.bdV, t.consulta)
    }
    for (let i = 0; i < 6; i++) {
      await Promise.all(Array.from({ length: 55 }, llegar))
      await mirar()
    }
    const cierre = Promise.all([...Array.from({ length: 20 }, llegar), cerrarConsulta(t.bdV, t.consulta), cerrarConsulta(t.bdV, t.consulta)])
    await cierre
    await mirar()
    const bloques = await t.bdV.consultar('SELECT cantidad, (SELECT count(*)::int FROM votos v WHERE v.bloque = b.numero) AS reales FROM bloques b ORDER BY numero')
    expect(bloques.every((b) => b.cantidad === b.reales && b.cantidad >= 50)).toBe(true)
    expect(bloques.slice(0, -1).every((b) => b.cantidad === 50)).toBe(true)
    expect((await t.bdV.consultar('SELECT 1 FROM votos WHERE bloque IS NULL'))).toHaveLength(0)
  }, 60_000)

  it('con menos de 50 votos cierra sin bloques ni resultados', async () => {
    const otra = await preparar()
    await otra.bdV.consultar(
      `INSERT INTO votos (consulta_id, seudonimo, comprobante, voto) SELECT $1, n::text, n::text, '{}' FROM generate_series(1, 49) n`,
      [otra.consulta.config.id])
    await cerrarConsulta(otra.bdV, otra.consulta)
    expect(await otra.get(`votacion/consultas/${otra.consulta.config.id}/resultados`)).toMatchObject({ abierta: false, contados: 0, enEspera: 0 })
    expect((await otra.get(`votacion/consultas/${otra.consulta.config.id}/comprobantes`)).comprobantes).toHaveLength(0)
    await otra.cerrar()
  }, 60_000)
})
