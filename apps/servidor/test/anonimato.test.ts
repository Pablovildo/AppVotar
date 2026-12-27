// Pruebas para auditar el anonimato. Cada una corresponde a una afirmación de docs/anonimato.md.
// Votan personas inventadas, se copia todo lo que quedó guardado y se busca cualquier dato que una a alguien con su voto.
import { codigoDePersona, comprobante, firmarVoto, cifrarVoto, nuevaClaveDeFirma, type VotoFirmado } from '@appvotar/cripto'
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { abrirHerramienta } from '@appvotar/custodio'
import type { Bd } from '../src/bd.ts'
import { registroDe, seudonimoDe } from '../src/identidad/servicio.ts'
import { cerrarConsulta } from '../src/votacion/escrutinio.ts'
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
    expect(i.habilitados).toEqual(['consulta_id text', 'seudonimo text'])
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
})
