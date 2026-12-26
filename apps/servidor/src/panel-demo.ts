// Panel para recorrer la demo una sola persona: agrega votos inventados y hace de custodios.
// Se registra únicamente desde demo.ts.
import { cifrarVoto, type Consulta } from '@appvotar/cripto'
import { abrirHerramienta, type Pedir } from '@appvotar/custodio'
import type { FastifyInstance } from 'fastify'
import { randomBytes } from 'node:crypto'
import type { Bd } from './bd.ts'
import { Aviso, configurar, objeto } from './http.ts'
import { cerrarConsulta } from './votacion/escrutinio.ts'
import { buscarConsulta, guardarVoto } from './votacion/servicio.ts'

export type OpcionesPanel = {
  bd: Bd
  archivoCustodio(consulta: string, numero: number): string
  nuevaConsulta(): Promise<void>
}

export async function panelDemo(app: FastifyInstance, o: OpcionesPanel): Promise<void> {
  const { bd } = o
  await configurar(app, 120)
  // Pasa por la misma puerta que un custodio real.
  const pedir: Pedir = async (ruta, ficha, cuerpo) => {
    const r = await app.inject({
      method: cuerpo ? 'POST' : 'GET', url: `/api/votacion/${ruta}`,
      headers: { authorization: `Bearer ${ficha}` }, ...(cuerpo && { payload: cuerpo }),
    })
    if (r.statusCode !== 200) throw new Aviso(r.statusCode, r.json().mensaje)
    return r.json()
  }
  let ocupado = false
  const deAUno = async <T>(f: () => Promise<T>): Promise<T> => {
    if (ocupado) throw new Aviso(409, 'Hay otra acción en curso. Esperá unos segundos.')
    ocupado = true
    try {
      return await f()
    } finally {
      ocupado = false
    }
  }
  const actual = async () => {
    const [c] = await bd.consultar('SELECT id FROM consultas ORDER BY numero DESC LIMIT 1')
    return buscarConsulta(bd, c!.id)
  }
  const conCustodio = async <T>(consulta: Consulta, n: number, f: (h: Awaited<ReturnType<typeof abrirHerramienta>>) => Promise<T>) => {
    const h = await abrirHerramienta(o.archivoCustodio(consulta.config.id, n), pedir)
    try {
      return await f(h)
    } finally {
      h.cerrar()
    }
  }

  app.get('/', async () => {
    const { consulta, abierta } = await actual()
    const { id, titulo, custodios, umbral, tamanioBloque } = consulta.config
    const [{ votos, sueltos }] = await bd.consultar(
      'SELECT count(*)::int AS votos, count(*) FILTER (WHERE bloque IS NULL)::int AS sueltos FROM votos WHERE consulta_id = $1', [id]) as any
    const filas = await bd.consultar(
      `SELECT n AS numero, (SELECT count(*)::int FROM bloques b WHERE b.consulta_id = $1 AND b.resultado IS NULL AND NOT EXISTS
         (SELECT 1 FROM partes p WHERE p.consulta_id = b.consulta_id AND p.bloque = b.numero AND p.custodio = n)) AS pendientes
       FROM generate_series(1, $2::int) n ORDER BY n`, [id, custodios])
    return { id, titulo, abierta, umbral, tamanioBloque, votos, sueltos, custodios: filas }
  })

  app.post<{ Body: { cantidad: number } }>(
    '/votos', { schema: { body: objeto({ cantidad: { type: 'integer', minimum: 1, maximum: 50 } }) } },
    ({ body }) => deAUno(async () => {
      const { consulta, abierta } = await actual()
      if (!abierta) throw new Aviso(409, 'La consulta ya cerró.')
      for (let i = 0; i < body.cantidad; i++) {
        const elecciones = Object.fromEntries(consulta.config.preguntas.map((p) => {
          // La primera opción sale más seguido, para que el resultado no quede parejo.
          const n = Math.floor(Math.random() ** 1.6 * p.opciones.length)
          return [p.id, p.opciones[n]!]
        }))
        const seudonimo = randomBytes(32).toString('hex')
        await guardarVoto(bd, consulta, seudonimo, await cifrarVoto(consulta, seudonimo, elecciones))
        await new Promise((sigue) => setImmediate(sigue))
      }
      return {}
    }))

  app.post<{ Params: { n: string } }>('/custodios/:n', ({ params }) => deAUno(async () => {
    const { consulta } = await actual()
    const n = Number(params.n)
    if (!Number.isInteger(n) || n < 1 || n > consulta.config.custodios) throw new Aviso(404, 'No existe ese custodio.')
    return conCustodio(consulta, n, async (h) => {
      const [bloque] = await h.pendientes()
      if (!bloque) throw new Aviso(409, 'Este custodio no tiene bloques para abrir.')
      return { bloque: bloque.numero, publicado: await h.abrir(bloque) }
    })
  }))

  app.post('/cierre', () => deAUno(async () => {
    await cerrarConsulta(bd, (await actual()).consulta)
    return {}
  }))

  app.post('/consulta', () => deAUno(async () => {
    if ((await actual()).abierta) throw new Aviso(409, 'Primero cerrá la consulta actual.')
    await o.nuevaConsulta()
    return {}
  }))
}
