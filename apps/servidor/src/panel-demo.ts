// Panel para recorrer la demo una sola persona: agrega votos inventados y hace de custodios.
// Se registra únicamente desde demo.ts.
import { cifrarVoto, firmarVoto, nuevaClaveDeFirma, type Consulta } from '@appvotar/cripto'
import { abrirHerramienta } from '@appvotar/custodio'
import cookie from '@fastify/cookie'
import type { FastifyInstance } from 'fastify'
import { administradorActual } from './admin/servicio.ts'
import type { Bd } from './bd.ts'
import { existsSync, readFileSync } from 'node:fs'
import { inscribirSimulado, pedirInterno, simularCustodios } from './consulta-demo.ts'
import { Aviso, configurar, objeto } from './http.ts'
import { buscarConsulta, FASE, type Invitacion } from './votacion/consultas.ts'
import { cerrarConsulta } from './votacion/escrutinio.ts'
import { avanzarCierres, type PedirGrupos, type PedirRegistro } from './votacion/tablas.ts'
import { guardarVoto } from './votacion/servicio.ts'

export type OpcionesPanel = {
  bd: Bd
  archivoCustodio(consulta: string, numero: number): string
  /** Copia de las invitaciones que dejó el administrador, para poder hacer de custodio. */
  archivoInvitaciones(consulta: string): string
  nuevaConsulta(): Promise<void>
  /** Crea personas inventadas que cumplen los requisitos y devuelve con qué seudónimo votan y qué edad tienen. */
  crearVotantes(consulta: Consulta, cantidad: number): Promise<{ seudonimo: string; edad: number; habilitar(clave: string): string }[]>
  pedirGrupos: PedirGrupos
  pedirRegistro: PedirRegistro
  servidor?: string
  /** En internet, solo lo usa quien administra. En una computadora propia no hace falta. */
  soloAdministradores?: boolean
  /** Después de cada acción: los custodios simulados cambiaron sus archivos. */
  alTerminar?(): Promise<void>
}

export async function panelDemo(app: FastifyInstance, o: OpcionesPanel): Promise<void> {
  const { bd } = o
  await configurar(app, 120)
  if (o.soloAdministradores) {
    await app.register(cookie)
    app.addHook('onRequest', async (pedido) => {
      await administradorActual(bd, pedido).catch(() => {
        throw new Aviso(401, 'Este panel es de quien administra la demo. Entrá primero desde "Administrar consultas", al pie del inicio.', 'sin-sesion')
      })
    })
  }
  const pedir = pedirInterno(app)
  let ocupado = false
  const deAUno = async <T>(f: () => Promise<T>): Promise<T> => {
    if (ocupado) throw new Aviso(409, 'Hay otra acción en curso. Esperá unos segundos.')
    ocupado = true
    try {
      return await f()
    } finally {
      await o.alTerminar?.().catch((e) => console.error('No se pudieron guardar los archivos de los custodios', e?.code ?? e?.name))
      ocupado = false
    }
  }
  type ConId = { Params: { id: string } }
  const conCustodio = async <T>(consulta: Consulta, n: number, f: (h: Awaited<ReturnType<typeof abrirHerramienta>>) => Promise<T>) => {
    const h = await abrirHerramienta(o.archivoCustodio(consulta.config.id, n), pedir)
    try {
      return await f(h)
    } finally {
      h.cerrar()
    }
  }

  app.get('/', () => bd.consultar(
    `SELECT id, config->>'titulo' AS titulo, estado FROM consultas WHERE estado <> 'borrador' ORDER BY numero DESC`))

  app.get<ConId>('/:id', async ({ params: { id } }) => {
    const [c] = await bd.consultar(`SELECT config, estado, ${FASE} AS fase FROM consultas WHERE id = $1 AND estado <> 'borrador'`, [id])
    if (!c) throw new Aviso(404, 'No encontramos esa consulta.')
    const { titulo, umbral, avales, tamanioBloque } = c.config
    const [{ votos, sueltos }] = await bd.consultar(
      'SELECT count(*)::int AS votos, count(*) FILTER (WHERE bloque IS NULL)::int AS sueltos FROM votos WHERE consulta_id = $1', [id]) as any
    const custodios = await bd.consultar(
      `SELECT k.numero, k.nombre, k.confirmo, 
         (SELECT count(*)::int FROM bloques b WHERE b.consulta_id = $1 AND b.resultado IS NULL
           AND NOT EXISTS (SELECT 1 FROM avales a WHERE a.consulta_id = $1 AND a.bloque = b.numero AND a.custodio = k.numero)) AS firmar,
         (SELECT count(*)::int FROM bloques b WHERE b.consulta_id = $1 AND b.resultado IS NULL
           AND (SELECT count(*) FROM avales a WHERE a.consulta_id = $1 AND a.bloque = b.numero) >= $2
           AND NOT EXISTS (SELECT 1 FROM partes p WHERE p.consulta_id = $1 AND p.bloque = b.numero AND p.custodio = k.numero)) AS abrir,
         (SELECT CASE WHEN EXISTS (SELECT 1 FROM partes_plan x WHERE x.consulta_id = $1 AND x.custodio = k.numero) THEN NULL
             WHEN NOT EXISTS (SELECT 1 FROM avales a WHERE a.consulta_id = $1 AND a.bloque = 0 AND a.custodio = k.numero) THEN 'firmar'
             WHEN (SELECT count(*) FROM avales a WHERE a.consulta_id = $1 AND a.bloque = 0) >= $2 THEN 'abrir' END
           FROM planes l WHERE l.consulta_id = $1 AND l.resultado IS NULL) AS tablas
       FROM custodios k WHERE k.consulta_id = $1 ORDER BY k.numero`, [id, c.config.avales])
    return {
      id, titulo, estado: c.estado, fase: c.fase, umbral, avales, tamanioBloque, votos, sueltos,
      custodios: custodios.map((k) => ({ ...k, simulado: existsSync(o.archivoCustodio(id, k.numero)) })),
    }
  })

  // Suma a los custodios que falten y hace avanzar a todos los simulados.
  app.post<ConId>('/:id/claves', ({ params: { id } }) => deAUno(async () => {
    const [c] = await bd.consultar('SELECT estado FROM consultas WHERE id = $1', [id])
    if (c?.estado !== 'claves') throw new Aviso(409, 'Esta consulta no está esperando claves.')
    const libres = await bd.consultar('SELECT numero FROM custodios WHERE consulta_id = $1 AND ficha_hash IS NULL', [id])
    const invitaciones = JSON.parse(readFileSync(o.archivoInvitaciones(id), 'utf8')) as Invitacion[]
    for (const i of invitaciones)
      if (libres.some((l) => l.numero === i.numero)) await inscribirSimulado(pedir, o.archivoCustodio(id, i.numero), i, o.servidor)
    const archivos = invitaciones.map((i) => o.archivoCustodio(id, i.numero)).filter((f) => existsSync(f))
    await simularCustodios(pedir, archivos)
    return {}
  }))

  app.post<ConId & { Body: { cantidad: number } }>(
    '/:id/votos', { schema: { body: objeto({ cantidad: { type: 'integer', minimum: 1, maximum: 50 } }) } },
    ({ params, body }) => deAUno(async () => {
      const { consulta, fase } = await buscarConsulta(bd, params.id)
      if (fase !== 'abierta') throw new Aviso(409, 'La consulta no está abierta.')
      for (const { seudonimo, edad, habilitar } of await o.crearVotantes(consulta, body.cantidad)) {
        const elecciones = Object.fromEntries(consulta.config.preguntas.map((p) => {
          // Los más jóvenes prefieren las primeras opciones, para que las tablas muestren algo.
          const n = Math.floor(Math.random() ** (edad < 45 ? 2 : 1) * p.opciones.length)
          return [p.id, p.opciones[n]!]
        }))
        const clave = nuevaClaveDeFirma()
        await guardarVoto(bd, consulta, seudonimo, firmarVoto(consulta, await cifrarVoto(consulta, seudonimo, elecciones), clave, habilitar(clave.publica)))
        await new Promise((sigue) => setImmediate(sigue))
      }
      return {}
    }))

  app.post<{ Params: { id: string; n: string } }>('/:id/custodios/:n', ({ params }) => deAUno(async () => {
    const { consulta } = await buscarConsulta(bd, params.id)
    const n = Number(params.n)
    if (!Number.isInteger(n) || n < 1 || n > consulta.config.custodios) throw new Aviso(404, 'No existe ese custodio.')
    if (!existsSync(o.archivoCustodio(consulta.config.id, n))) throw new Aviso(409, 'Este custodio usa su propia herramienta, no el panel.')
    return conCustodio(consulta, n, async (h) => {
      const { firmar, abrir: [bloque] } = await h.pendientes()
      for (const b of firmar) await h.firmar(b)
      if (firmar.length) return { hizo: 'firmo-bloques', cuantos: firmar.length }
      if (bloque) return { hizo: 'abrio-bloque', bloque: bloque.numero, publicado: await h.abrir(bloque) }
      const plan = await h.tablas()
      if (plan?.paso === 'firmar') {
        await h.firmarTablas(plan)
        return { hizo: 'firmo-tablas' }
      }
      if (plan?.paso === 'abrir') return { hizo: 'abrio-tablas', publicado: await h.abrirTablas(plan) }
      throw new Aviso(409, 'Este custodio no tiene nada para hacer: faltan las firmas de los demás.')
    })
  }))

  // Atajo de la demo: una consulta real solo cierra en su fecha.
  app.post<ConId>('/:id/cierre', ({ params }) => deAUno(async () => {
    await cerrarConsulta(bd, (await buscarConsulta(bd, params.id)).consulta)
    await avanzarCierres(bd, o)
    return {}
  }))

  app.post('/', () => deAUno(async () => {
    await o.nuevaConsulta()
    return {}
  }))
}
