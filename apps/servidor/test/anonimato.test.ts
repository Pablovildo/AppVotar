// Pruebas para auditar el anonimato. Cada una corresponde a una afirmación de docs/anonimato.md.
// Votan personas inventadas, se copia todo lo que quedó guardado y se busca cualquier dato que una a alguien con su voto.
import { codigoDePersona, comprobante, firmarVoto, cifrarVoto, nuevaClaveDeFirma, verificarBloque, type VotoFirmado } from '@appvotar/cripto'
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { abrirHerramienta } from '@appvotar/custodio'
import type { Bd } from '../src/bd.ts'
import { anotarHabilitado, mezclarHabilitados, registroDe, seudonimoDe } from '../src/identidad/servicio.ts'
import { armarBloques, borrarOrden, borrarVotos, cerrarConsulta, mezclarAbiertas } from '../src/votacion/escrutinio.ts'
import { traerRegistros } from '../src/votacion/tablas.ts'
import { preparar } from './ayuda.ts'

const PERSONAS = 60
const OPCIONES = ['Una plaza', 'Una biblioteca', 'Voto en blanco']
type Persona = { dni: string; email: string; sesion: string; seudonimo: string; clave: string; opcion: string; firmado: VotoFirmado; recibido: string }

let t: Awaited<ReturnType<typeof preparar>>
const gente: Persona[] = []
/** Las bases completas, como las vería quien las robe o las administre. */
let baseIdentidad = '', baseVotacion = ''

const tablasDe = async (bd: Bd) => (await bd.consultar(
  `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`)).map((f) => f.t as string)
const columnasDe = async (bd: Bd) => {
  const r: Record<string, string[]> = {}
  for (const f of await bd.consultar(
    `SELECT table_name AS t, column_name || ' ' || data_type AS c FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`))
    (r[f.t] ??= []).push(f.c)
  return r
}
const volcar = async (bd: Bd) => {
  const todo: Record<string, unknown> = {}
  for (const tabla of await tablasDe(bd)) todo[tabla] = await bd.consultar(`SELECT * FROM "${tabla}"`)
  return JSON.stringify(todo, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
}

beforeAll(async () => {
  t = await preparar()
  const { id } = t.consulta.config
  // El recorrido real: validar identidad, crear la cuenta, pedir permiso y votar, todo por la red.
  for (let i = 0; i < PERSONAS; i++) {
    const dni = String(99_300_010 + i), email = `persona${i}@ejemplo.test`, opcion = OPCIONES[i % 3]!
    const { sesion } = await t.alta(dni, email)
    const clave = nuevaClaveDeFirma()
    const p = (await t.post('identidad/permiso', { consulta: id, clave: clave.publica }, sesion)).datos
    const firmado = firmarVoto(t.consulta, await cifrarVoto(t.consulta, p.seudonimo, { destino: opcion }), clave, p.habilitacion)
    const pedido = { permiso: p.permiso, ...firmado }
    expect((await t.post('votacion/votos', pedido)).estado).toBe(200)
    gente.push({ dni, email, sesion, seudonimo: p.seudonimo, clave: clave.publica, opcion, firmado, recibido: JSON.stringify(pedido) })
  }
  ;[baseIdentidad, baseVotacion] = await Promise.all([volcar(t.bdI), volcar(t.bdV)])
}, 120_000)
afterAll(() => t.cerrar())

describe('lo que guarda cada servicio', () => {
  it('[S1] la base de votación no tiene DNI, email ni ningún dato de las personas', async () => {
    for (const p of gente) for (const dato of [p.dni, p.email]) expect(baseVotacion).not.toContain(dato)
    const cuentas = await t.bdI.consultar('SELECT dni_hmac, nacimiento, clave_hash FROM cuentas')
    expect(cuentas).toHaveLength(PERSONAS)
    for (const c of cuentas) for (const dato of [c.dni_hmac, c.nacimiento, c.clave_hash]) expect(baseVotacion).not.toContain(dato)
  })

  it('[S2] la base de identidad no tiene votos, comprobantes ni la clave con que se firmó cada voto', () => {
    for (const p of gente) {
      const { c1, c2 } = p.firmado.voto.respuestas[0]!.opciones[0]!.cifrado
      for (const dato of [comprobante(p.firmado.voto), c1, c2, p.clave, p.firmado.credencial.habilitacion, p.firmado.credencial.firma])
        expect(baseIdentidad).not.toContain(dato)
    }
    for (const opcion of OPCIONES) expect(baseIdentidad).not.toContain(opcion)
  })

  it('[S3] el DNI tampoco se puede leer en la base de identidad', () => {
    for (const p of gente) expect(baseIdentidad.replaceAll(p.email, '')).not.toContain(p.dni)
  })

  it('[S4] nada dice cuándo votó cada uno: la lista de columnas es exactamente esta', async () => {
    const v = await columnasDe(t.bdV), i = await columnasDe(t.bdI)
    expect(v.votos).toEqual(['bloque integer', 'comprobante text', 'consulta_id text', 'credencial jsonb', 'seudonimo text', 'voto jsonb'])
    expect(v.bloques).toEqual(['cantidad integer', 'consulta_id text', 'numero integer', 'prueba jsonb', 'resultado jsonb', 'tanda integer'])
    expect(i.habilitados).toEqual(['consulta_id text', 'mezclado boolean', 'seudonimo text'])
    expect(i.cuentas).toEqual(['ciudad text', 'clave_hash text', 'dni_hmac text', 'email text', 'id bigint', 'nacimiento text', 'provincia text', 'sexo text'])
    // Únicas fechas de identidad: vencimientos de sesiones y trámites, que se borran solos.
    const conFecha = Object.entries(i).flatMap(([tabla, cs]) => cs.filter((c) => /timestamp|date|time/.test(c)).map((c) => `${tabla}.${c}`))
    expect(conFecha).toEqual(['sesiones.vence timestamp with time zone', 'tramites.vence timestamp with time zone'])
    // El vencimiento de la sesión está redondeado a la hora: no dice en qué minuto entró la persona.
    for (const { vence } of await t.bdI.consultar('SELECT vence FROM sesiones')) expect(new Date(vence).getTime() % 3600_000).toBe(0)
  })
})

describe('lo que viaja', () => {
  it('[V1] el pedido de voto no lleva la opción, el DNI, el email ni la sesión', () => {
    for (const p of gente) for (const dato of [...OPCIONES, p.dni, p.email, p.sesion]) expect(p.recibido).not.toContain(dato)
  })

  it('[V2] el seudónimo no se puede calcular sin la clave secreta de identidad', async () => {
    const { id } = t.consulta.config
    const cuentas = await t.bdI.consultar('SELECT dni_hmac FROM cuentas')
    const con = (clave: Buffer, consulta = id) => cuentas.map((c) => seudonimoDe(clave, c.dni_hmac, consulta)).sort()
    const reales = gente.map((p) => p.seudonimo).sort()
    expect(con(randomBytes(32)).some((s) => reales.includes(s))).toBe(false)
    // En otra consulta la misma persona tiene otro: no se puede seguir a alguien de una a otra.
    expect(con(t.claveSeudonimos, 'otra-consulta').some((s) => reales.includes(s))).toBe(false)
    // Límite conocido [L2]: identidad, con su clave, sí sabe qué seudónimo es de quién.
    expect(con(t.claveSeudonimos)).toEqual(reales)
  })
})

describe('lo que se publica', () => {
  it('[P1] ni los resultados ni los comprobantes muestran seudónimos, votos cifrados o quién votó qué', async () => {
    const { id } = t.consulta.config
    await cerrarConsulta(t.bdV, t.consulta)
    await traerRegistros(t.bdV, (c) => registroDe({ bd: t.bdI, claveFirma: t.firma.privateKey }, c))
    await t.firmarTodo()
    for (const n of [1, 2]) {
      const h = await abrirHerramienta(t.archivoCustodio(id, n), t.pedir)
      try { for (const b of (await h.pendientes()).abrir) await h.abrir(b) } finally { h.cerrar() }
    }
    const rutas = ['', `/${id}`, `/${id}/resultados`, `/${id}/comprobantes`, `/${id}/registro`]
    const [, , resultados, comprobantes, registro] = await Promise.all(rutas.map((r) => t.get(`votacion/consultas${r}`)))
    const publico = JSON.stringify(await Promise.all(rutas.map((r) => t.get(`votacion/consultas${r}`))))
    expect(resultados).toMatchObject({ contados: PERSONAS, habilitados: PERSONAS })
    for (const o of resultados.preguntas[0].opciones) expect(o.votos).toBe(gente.filter((p) => p.opcion === o.nombre).length)
    for (const p of gente) {
      const cifrados = p.firmado.voto.respuestas.flatMap((r) => r.opciones.flatMap((o) => [o.cifrado.c1, o.cifrado.c2]))
      for (const dato of [p.dni, p.email, p.seudonimo, p.clave, ...cifrados]) expect(publico).not.toContain(dato)
    }
    // El registro de habilitados y la lista de votos no comparten ningún código, y los dos van ordenados: no se pueden emparejar.
    const votos: string[] = comprobantes.pruebas.flatMap((p: any) => p.votos)
    expect(registro.registro.personas.some((c: string) => votos.includes(c))).toBe(false)
    for (const lista of [registro.registro.personas, votos]) expect(lista).toEqual([...lista].sort())
    expect(registro.registro.personas).toEqual(gente.map((p) => codigoDePersona(t.consulta.huella, p.seudonimo)).sort())
  }, 60_000)

  it('[P2] después de contar, la base de votación tiene el total y sigue sin tener ningún voto abierto', async () => {
    const despues = await volcar(t.bdV)
    for (const p of gente) for (const dato of [p.dni, p.email]) expect(despues).not.toContain(dato)
    const votos = JSON.stringify(await t.bdV.consultar(`SELECT voto::text, credencial::text FROM votos`))
    for (const opcion of OPCIONES) expect(votos).not.toContain(opcion)
    // Lo único abierto en toda la base son sumas de 50 votos o más.
    for (const b of await t.bdV.consultar('SELECT cantidad, resultado FROM bloques')) {
      expect(b.cantidad).toBeGreaterThanOrEqual(50)
      expect(Object.values(b.resultado.destino as Record<string, number>).reduce((a, n) => a + n)).toBe(b.cantidad)
    }
  })

  it('[B1] a los 30 días se borran los votos cifrados y su unión con cada persona; lo publicado no cambia', async () => {
    const { id } = t.consulta.config
    const publico = async () => Promise.all(['resultados', 'comprobantes', 'registro'].map((r) => t.get(`votacion/consultas/${id}/${r}`)))
    const antes = await publico()
    const correr = (dias: number) => t.bdV.consultar(`UPDATE consultas SET cierra = now() - $1 * interval '1 day'`, [dias])
    await correr(29)
    await borrarVotos(t.bdV)
    expect((await t.bdV.consultar('SELECT 1 FROM votos WHERE voto IS NOT NULL AND credencial IS NOT NULL'))).toHaveLength(PERSONAS)
    // Si a los custodios les falta abrir un bloque, no se pierde su resultado.
    await correr(31)
    const [b] = await t.bdV.consultar('SELECT resultado FROM bloques')
    await t.bdV.consultar('UPDATE bloques SET resultado = NULL')
    await borrarVotos(t.bdV)
    expect((await t.bdV.consultar('SELECT 1 FROM votos WHERE voto IS NOT NULL'))).toHaveLength(PERSONAS)
    await t.bdV.consultar('UPDATE bloques SET resultado = $1', [JSON.stringify(b!.resultado)])

    await t.bdV.ejecutar('ANALYZE')
    await borrarVotos(t.bdV)
    const base = await volcar(t.bdV) + JSON.stringify(await t.bdV.consultar(`SELECT histogram_bounds::text, most_common_vals::text FROM pg_stats WHERE tablename = 'votos'`))
    for (const p of gente) {
      const { c1, c2 } = p.firmado.voto.respuestas[0]!.opciones[0]!.cifrado
      for (const dato of [p.seudonimo, p.clave, p.firmado.credencial.habilitacion, c1, c2]) expect(base).not.toContain(dato)
    }
    expect(await publico()).toEqual(antes)
    await Promise.all(antes[1].pruebas.map((p: any) => verificarBloque(antes[1].consulta, p))) // Los totales se pueden seguir comprobando.
    expect(await t.bdV.consultar('SELECT DISTINCT sin_rastros, votos_borrados FROM consultas')).toEqual([{ sin_rastros: true, votos_borrados: true }])
    await expect(t.pedir('custodio/bloques/1', t.fichas[0]!)).rejects.toThrow('ya se borraron')
  }, 30_000)
})

describe('el orden interno de la base', () => {
  let o: Awaited<ReturnType<typeof preparar>>
  beforeAll(async () => { o = await preparar() }, 60_000)
  afterAll(() => o.cerrar())
  const llegada = (n: number) => `s${String(n).padStart(4, '0')}`
  let total = 0
  /** Llegan de a uno, y cada voto ocupa lugar fuera de la fila, como los reales. */
  const llegar = async (n: number) => {
    for (const fin = total + n; total < fin; total++) {
      await o.bdV.consultar(`INSERT INTO votos (consulta_id, seudonimo, comprobante, voto) VALUES ($1, $2, $2, $3)`,
        [o.consulta.config.id, llegada(total), JSON.stringify(randomBytes(4000).toString('base64'))])
      await anotarHabilitado(o.bdI, o.consulta.config.id, llegada(total))
    }
  }
  /** Las tres maneras de leer el orden: número de escritura, lugar en el archivo y número de los datos guardados aparte. */
  const pistas = async (bd: Bd, tabla: string, donde = 'true') => {
    const filas = await bd.consultar(`SELECT seudonimo AS s, xmin::text AS escritura FROM ${tabla} WHERE ${donde} ORDER BY ctid`)
    const escrituras = new Map<string, number>()
    for (const f of filas) escrituras.set(f.escritura, (escrituras.get(f.escritura) ?? 0) + 1)
    return { enOrden: enOrden(filas.map((f) => f.s)), menorTanda: Math.min(...escrituras.values()), filas: filas.length }
  }
  /** Con orden al azar, cerca de la mitad de los vecinos están en orden. Con el de llegada, todos. */
  const enOrden = (s: string[]) => s.slice(1).filter((x, i) => x > s[i]!).length / (s.length - 1)
  const aparte = async () => {
    const [t] = await o.bdV.consultar(`SELECT reltoastrelid::regclass::text AS t FROM pg_class WHERE relname = 'votos'`)
    const numeros = await o.bdV.consultar(`SELECT DISTINCT chunk_id FROM ${t!.t}`)
    return numeros.length
  }

  it('[O1] sin mezclar, PostgreSQL dice en qué orden votó cada uno: esta es la fuga', async () => {
    await llegar(99)
    expect(await pistas(o.bdV, 'votos')).toEqual({ enOrden: 1, menorTanda: 1, filas: 99 })
    expect(await pistas(o.bdI, 'habilitados')).toEqual({ enOrden: 1, menorTanda: 1, filas: 99 })
  })

  it('[O2] cada bloque nuevo borra el orden de todos los votos que esperaban, y no pierde ninguno', async () => {
    await llegar(1)
    await armarBloques(o.bdV, o.consulta)
    for (const donde of ['bloque = 1', 'bloque IS NULL']) {
      const p = await pistas(o.bdV, 'votos', donde)
      expect(p).toMatchObject({ menorTanda: 50, filas: 50 })
      expect(Math.abs(p.enOrden - 0.5)).toBeLessThan(0.35)
    }
    expect(await aparte()).toBe(100) // No quedan copias viejas.
    expect((await o.bdV.consultar('SELECT seudonimo FROM votos ORDER BY 1')).map((f) => f.seudonimo)).toEqual(Array.from({ length: 100 }, (_, i) => llegada(i)))
    expect((await o.bdV.consultar('SELECT seudonimo = comprobante AS bien FROM votos')).every((f) => f.bien)).toBe(true)
    await mezclarHabilitados(o.bdI)
    const h = await pistas(o.bdI, 'habilitados')
    expect(h).toMatchObject({ menorTanda: 100, filas: 100 })
    expect(Math.abs(h.enOrden - 0.5)).toBeLessThan(0.3)
  })

  it('[O3] una copia de seguridad tampoco lo guarda', async () => {
    await llegar(40)
    await mezclarHabilitados(o.bdI) // Son menos de 50: esperan a la próxima tanda.
    expect((await pistas(o.bdI, 'habilitados', 'NOT mezclado')).enOrden).toBe(1)
    await Promise.all([mezclarAbiertas(o.bdV), mezclarHabilitados(o.bdI, true)])
    expect((await pistas(o.bdV, 'votos', 'bloque IS NULL')).menorTanda).toBe(90)
    expect((await pistas(o.bdI, 'habilitados')).menorTanda).toBe(40)
  })

  it.each(['cerrar', 'cancelar'])('[O4] al %s se borra lo que falte, una sola vez, y no se pierde ningún voto', async (como) => {
    if (como === 'cancelar') {
      await o.cerrar()
      o = await preparar()
      total = 0
    }
    await llegar(7)
    if (como === 'cerrar') await cerrarConsulta(o.bdV, o.consulta)
    else await o.bdV.consultar(`UPDATE consultas SET estado = 'cancelada'`)
    await borrarOrden(o.bdV)
    const p = await pistas(o.bdV, 'votos')
    expect(p.filas).toBe(total)
    expect(p.menorTanda).toBeGreaterThanOrEqual(7)
    expect(await aparte()).toBe(total)
    const archivo = async () => (await o.bdV.consultar(`SELECT pg_relation_filenode('votos') AS n`))[0]!.n
    const antes = await archivo()
    await borrarOrden(o.bdV)
    expect(await archivo()).toBe(antes)
  }, 60_000)
})
