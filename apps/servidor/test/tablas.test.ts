import type { Consulta, Tabla } from '@appvotar/cripto'
import { abrirHerramienta } from '@appvotar/custodio'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { armarTablas, type Votante } from '../src/identidad/grupos.ts'
import { gruposDe, registroDe } from '../src/identidad/servicio.ts'
import { cerrarConsulta } from '../src/votacion/escrutinio.ts'
import { guardarVoto } from '../src/votacion/servicio.ts'
import { leerGrupos, prepararPlanes, traerRegistros, vencerPlanes, type PedirGrupos } from '../src/votacion/tablas.ts'
import { preparar } from './ayuda.ts'

const TODAS = { dimensiones: ['sexo', 'edad', 'provincia', 'ciudad'] as const, minimo: 50 }
const gente = (...partes: [number, Partial<Votante>][]): Votante[] => {
  let n = 0
  return partes.flatMap(([cuantos, d]) => Array.from({ length: cuantos }, () => (
    { voto: `v${n++}`, sexo: 'F', edad: 40, ciudad: 'Salta', provincia: 'Salta', ...d })))
}
const tamanios = (v: Votante[], dimension: string) =>
  Object.fromEntries(armarTablas(TODAS, v).find((t) => t.dimension === dimension)?.grupos.map((g) => [g.nombre, g.votos.length]) ?? [])

describe('unión de grupos chicos', () => {
  it('une X con el grupo más chico y lo dice', () => {
    expect(tamanios(gente([80, {}], [60, { sexo: 'M' }], [3, { sexo: 'X' }]), 'sexo')).toEqual({ F: 80, 'M y X': 63 })
    expect(tamanios(gente([80, {}], [40, { sexo: 'M' }], [3, { sexo: 'X' }]), 'sexo')).toEqual({}) // quedaría un solo grupo
  })
  it('une edades vecinas', () => {
    expect(tamanios(gente([60, { edad: 20 }], [10, { edad: 35 }], [55, { edad: 50 }], [70, { edad: 80 }]), 'edad'))
      .toEqual({ '16 a 29': 60, '30 a 59': 65, '60 o más': 70 })
  })
  it('une provincias y ciudades, y completa el resto con el siguiente más chico', () => {
    const v = gente([100, {}], [60, { ciudad: 'Cafayate' }], [5, { ciudad: 'Cachi' }], [90, { provincia: 'Chaco', ciudad: 'Resistencia' }],
      [30, { provincia: 'Jujuy', ciudad: 'Jujuy' }], [25, { provincia: 'La Rioja', ciudad: 'La Rioja' }])
    expect(tamanios(v, 'provincia')).toEqual({ Chaco: 90, Salta: 165, 'Otras provincias': 55 })
    expect(tamanios(v, 'ciudad')).toEqual({ 'Resistencia (Chaco)': 90, 'Salta (Salta)': 100, 'Resto de Salta': 65, 'Otras provincias': 55 })
  })
  it('no distingue tildes ni mayúsculas', () => {
    expect(tamanios(gente([30, { provincia: 'CORDOBA' }], [30, { provincia: 'Córdoba' }], [50, {}]), 'provincia')).toEqual({ CORDOBA: 60, Salta: 50 })
  })
})

describe('de punta a punta', () => {
  let t: Awaited<ReturnType<typeof preparar>>
  let consulta: Consulta
  const votos: { seudonimo: string; opcion: string }[] = []
  const pedirGrupos: PedirGrupos = (c, s) => gruposDe({ bd: t.bdI, claveSeudonimos: t.claveSeudonimos }, c, s)
  const conCustodio = async <T>(n: number, f: (h: Awaited<ReturnType<typeof abrirHerramienta>>) => Promise<T>) => {
    const h = await abrirHerramienta(t.archivoCustodio(consulta.config.id, n), t.pedir)
    try { return await f(h) } finally { h.cerrar() }
  }
  const grupos = async () => (await t.get(`votacion/consultas/${consulta.config.id}/resultados`)).grupos
  beforeAll(async () => {
    t = await preparar(undefined, { desagregacion: { ...TODAS, dimensiones: [...TODAS.dimensiones] } })
    consulta = t.consulta
    for (const [i, v] of (await t.crearVotantes(consulta, 160)).entries()) {
      const opcion = consulta.config.preguntas[0]!.opciones[i % 4]!
      votos.push({ seudonimo: v.seudonimo, opcion })
      expect(await guardarVoto(t.bdV, consulta, v.seudonimo, await t.emitir(consulta, v.seudonimo, { destino: opcion }))).toBe(true)
    }
  }, 60_000)
  afterAll(() => t.cerrar())

  it('no hay plan ni datos de grupos antes del cierre', async () => {
    await prepararPlanes(t.bdV, pedirGrupos, 0.2)
    expect(await t.bdV.consultar('SELECT 1 FROM planes')).toHaveLength(0)
    expect(await grupos()).toMatchObject({ tablas: null })
    expect(await conCustodio(1, (h) => h.tablas())).toBeNull()
  })

  it('publica las tablas con dos custodios, con los números correctos, y olvida quién está en cada grupo', async () => {
    await cerrarConsulta(t.bdV, consulta)
    await Promise.all([prepararPlanes(t.bdV, pedirGrupos, 0.2), prepararPlanes(t.bdV, pedirGrupos, 0.2)])
    const plan = (await conCustodio(1, (h) => h.tablas()))!
    expect(plan.tablas.length).toBeGreaterThan(0)
    await t.firmarTodo(undefined, [1, 2])
    await expect(conCustodio(1, (h) => h.abrirTablas(plan))).rejects.toThrow('hay 2 válidas de 3')
    expect(await conCustodio(1, (h) => h.tablas())).toMatchObject({ paso: 'esperar', faltan: ['ONG de Prueba'] })
    await t.firmarTodo()
    // Las partes de un custodio no sirven con la credencial de otro, ni incompletas.
    let partes: unknown[] = []
    const espia = await abrirHerramienta(t.archivoCustodio(consulta.config.id, 1), async (ruta, ficha, cuerpo) => {
      if (ruta === 'custodio/tablas' && cuerpo) partes = (cuerpo as { partes: unknown[] }).partes
      return t.pedir(ruta, ficha, cuerpo)
    })
    expect(await espia.abrirTablas(plan)).toBe(false)
    espia.cerrar()
    await expect(t.pedir('custodio/tablas', t.fichas[1]!, { partes })).rejects.toThrow('no es válida')
    await expect(t.pedir('custodio/tablas', t.fichas[1]!, { partes: partes.slice(1) })).rejects.toThrow('Faltan partes')
    expect(await conCustodio(1, (h) => h.tablas())).toBeNull()
    expect(await grupos()).toMatchObject({ tablas: null }) // con uno solo no se ve nada
    expect(await conCustodio(2, (h) => h.abrirTablas(plan))).toBe(true)

    const { tablas } = await grupos()
    for (const [i, tabla] of (tablas as any[]).entries()) {
      const p = tabla.preguntas[0]
      for (const [j, g] of plan.tablas[i]!.grupos.entries())
        for (const o of p.opciones)
          expect(o.votos[j]).toBe(votos.filter((v) => g.votos.includes(v.seudonimo) && v.opcion === o.nombre).length)
      expect(p.oculta).toBe(false)
      expect(tabla.grupos.every((g: any) => g.cantidad >= 50)).toBe(true)
    }
    expect(await t.bdV.consultar('SELECT tablas FROM planes')).toEqual([{ tablas: null }])
    expect(await t.bdV.consultar('SELECT 1 FROM partes_plan')).toHaveLength(0)
    expect(JSON.stringify(await grupos())).not.toContain(votos[0]!.seudonimo)
    expect(await conCustodio(3, (h) => h.tablas())).toBeNull()
  }, 60_000)

  it('cada custodio comprueba que los votos que firmó son de personas del registro de identidad', async () => {
    const traer = async () => {
      await t.bdV.consultar('DELETE FROM registros')
      await traerRegistros(t.bdV, (c) => registroDe({ bd: t.bdI, claveFirma: t.firma.privateKey }, c))
    }
    await t.bdV.consultar('DELETE FROM registros')
    expect(await conCustodio(1, (h) => h.registro())).toBeNull()
    await traer()
    expect(await conCustodio(1, (h) => h.registro())).toEqual({ personas: 160, votos: 160 })
    // Identidad esconde a alguien que votó.
    await t.bdI.consultar('DELETE FROM habilitados WHERE seudonimo = $1', [votos[0]!.seudonimo])
    await traer()
    await expect(conCustodio(1, (h) => h.registro())).rejects.toThrow('no figura en el registro')
    await t.bdI.consultar('INSERT INTO habilitados VALUES ($1, $2)', [consulta.config.id, votos[0]!.seudonimo])
  }, 30_000)

  it('identidad responde por una sola lista de votantes', async () => {
    await expect(pedirGrupos(consulta, votos.slice(0, 60).map((v) => v.seudonimo))).rejects.toThrow('otra lista')
  })
})

describe('casos que no se publican', () => {
  let t: Awaited<ReturnType<typeof preparar>>
  beforeAll(async () => {
    t = await preparar(undefined, { desagregacion: { dimensiones: ['sexo', 'edad'], minimo: 50 } })
    for (let i = 0; i < 100; i++) await guardarVoto(t.bdV, t.consulta, `s${String(i).padStart(3, '0')}`,
      await t.emitir(t.consulta, `s${String(i).padStart(3, '0')}`, { destino: i < 50 ? 'Una plaza' : i % 2 ? 'Una plaza' : 'Voto en blanco' }))
    await cerrarConsulta(t.bdV, t.consulta)
    // Los bloques se arman al azar: acá se fijan para armar el caso.
    await t.bdV.consultar(`UPDATE votos SET bloque = CASE WHEN seudonimo < 's050' THEN 1 ELSE 2 END`)
  }, 60_000)
  afterAll(() => t.cerrar())
  const s = (f: (i: number) => boolean) => Array.from({ length: 100 }, (_, i) => i).filter(f).map((i) => `s${String(i).padStart(3, '0')}`)
  const tabla = (dimension: 'sexo' | 'edad', f: (i: number) => boolean): Tabla => ({ dimension, grupos: [{ nombre: 'a', votos: s(f) }, { nombre: 'b', votos: s((i) => !f(i)) }] })

  it('si nadie abre las tablas a tiempo, borra qué voto está en cada grupo', async () => {
    const otra = await preparar(undefined, { desagregacion: { dimensiones: ['sexo'], minimo: 50 } })
    const { id } = otra.consulta.config
    await cerrarConsulta(otra.bdV, otra.consulta)
    await otra.bdV.consultar(`INSERT INTO planes VALUES ($1, '[{"dimension":"sexo","grupos":[]}]', '[]', NULL)`, [id])
    await vencerPlanes(otra.bdV)
    expect((await otra.bdV.consultar('SELECT tablas FROM planes'))[0]!.tablas).not.toBeNull()
    await otra.bdV.consultar(`UPDATE consultas SET cierra = now() - interval '31 days'`)
    await vencerPlanes(otra.bdV)
    expect(await otra.bdV.consultar('SELECT tablas, omitidas, resultado FROM planes')).toEqual([{ tablas: null, omitidas: ['sexo'], resultado: [] }])
    await otra.cerrar()
  }, 60_000)

  it('una consulta con problemas no frena las tablas de las demás', async () => {
    await expect(prepararPlanes(t.bdV, async () => { throw new Error('Hay votos sin cuenta') }, 0.2)).resolves.toBeUndefined()
  })

  it('saca la tabla que permite aislar a alguien y publica el resto; un grupo unánime oculta toda la tabla', async () => {
    // "edad" cambia de lugar a un votante de cada bloque: restando se los aísla. "sexo" coincide con los bloques.
    await prepararPlanes(t.bdV, async () => [tabla('sexo', (i) => i < 50), tabla('edad', (i) => (i < 49 || i === 50))], 0.2)
    expect(await leerGrupos(t.bdV, t.consulta)).toMatchObject({ omitidas: ['edad'], tablas: null })
    await t.firmarTodo()
    for (const n of [1, 3]) {
      const h = await abrirHerramienta(t.archivoCustodio(t.consulta.config.id, n), t.pedir)
      await h.abrirTablas((await h.tablas())!)
      h.cerrar()
    }
    const g = await leerGrupos(t.bdV, t.consulta)
    expect(g!.tablas).toMatchObject([{ dimension: 'sexo', preguntas: [{ oculta: true, opciones: [] }] }])
  }, 60_000)
})
