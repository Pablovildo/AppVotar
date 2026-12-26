import type { FastifyInstance } from 'fastify'
import type { KeyObject } from 'node:crypto'
import { bloquesPublicables, comprobante, verificarConsulta, verificarVoto, type Consulta, type Voto } from '@appvotar/cripto'
import type { Bd } from '../bd.ts'
import { Aviso, configurar, objeto, texto } from '../http.ts'
import { leerPermiso, type Permiso } from '../permisos.ts'

export type OpcionesVotacion = { bd: Bd; clavePermisos: KeyObject; maximoPorMinuto?: number }

// Sin fechas, IP ni datos personales. "orden" existe solo para armar los bloques.
const ESQUEMA = `
CREATE TABLE IF NOT EXISTS consultas (
  id text PRIMARY KEY,
  datos jsonb NOT NULL,
  abierta boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS votos (
  consulta_id text NOT NULL REFERENCES consultas,
  seudonimo text NOT NULL,
  orden bigint GENERATED ALWAYS AS IDENTITY,
  comprobante text NOT NULL,
  voto jsonb NOT NULL,
  PRIMARY KEY (consulta_id, seudonimo)
);`

const lista = (items: object, maxItems: number) => ({ type: 'array', items, minItems: 1, maxItems })
const HEX = texto(64, { pattern: '^[0-9a-f]+$' })
const PRUEBA = objeto({ d: HEX, r: HEX })
// Forma exacta: no se puede agregar nada, ni por error la opción elegida.
const VOTO = objeto({
  id: texto(64),
  consulta: HEX,
  respuestas: lista(objeto({
    pregunta: texto(64),
    opciones: lista(objeto({ cifrado: objeto({ c1: HEX, c2: HEX }), prueba: lista(PRUEBA, 2) }), 50),
    pruebaSuma: PRUEBA,
  }), 20),
})
const PERMISO = texto(1000)

export const prepararVotacion = (bd: Bd) => bd.ejecutar(ESQUEMA)

export async function publicarConsulta(bd: Bd, consulta: Consulta): Promise<void> {
  await verificarConsulta(consulta)
  await bd.consultar('INSERT INTO consultas (id, datos) VALUES ($1, $2)', [consulta.config.id, JSON.stringify(consulta)])
}

export async function servicioVotacion(app: FastifyInstance, o: OpcionesVotacion): Promise<void> {
  const { bd } = o
  await configurar(app, o.maximoPorMinuto ?? 60)
  await prepararVotacion(bd)

  const buscar = async (id: string) => {
    const [c] = await bd.consultar('SELECT datos, abierta FROM consultas WHERE id = $1', [id])
    if (!c) throw new Aviso(404, 'No encontramos esa consulta.')
    return { consulta: c.datos as Consulta, abierta: c.abierta as boolean }
  }
  const validarPermiso = async (permiso: string): Promise<Permiso> => {
    try {
      return await leerPermiso(o.clavePermisos, permiso)
    } catch {
      throw new Aviso(401, 'El permiso para votar venció. Probá de nuevo.', 'permiso-vencido')
    }
  }
  const registrado = async (p: Permiso): Promise<string | null> => {
    const [v] = await bd.consultar('SELECT comprobante FROM votos WHERE consulta_id = $1 AND seudonimo = $2', [p.consulta, p.seudonimo])
    return v?.comprobante ?? null
  }

  app.get('/consultas', async () =>
    (await bd.consultar('SELECT datos, abierta FROM consultas ORDER BY id')).map((c) => {
      const { id, titulo, descripcion, organizador } = (c.datos as Consulta).config
      return { id, titulo, descripcion, organizador, abierta: c.abierta }
    }))

  app.get<{ Params: { id: string } }>('/consultas/:id', async ({ params }) => buscar(params.id))

  // Se publica por bloques, en orden alfabético y con el total redondeado al bloque:
  // así la lista no revela cuándo entró cada voto.
  app.get<{ Params: { id: string } }>('/consultas/:id/comprobantes', async ({ params }) => {
    const { consulta, abierta } = await buscar(params.id)
    const { tamanioBloque } = consulta.config
    const [{ n }] = await bd.consultar('SELECT count(*)::int AS n FROM votos WHERE consulta_id = $1', [params.id]) as [{ n: number }]
    const hasta = bloquesPublicables(n, tamanioBloque, !abierta).at(-1)?.[1] ?? 0
    const filas = await bd.consultar(
      'SELECT comprobante FROM (SELECT comprobante FROM votos WHERE consulta_id = $1 ORDER BY orden LIMIT $2) t ORDER BY comprobante',
      [params.id, hasta])
    return { tamanioBloque, comprobantes: filas.map((f) => f.comprobante as string) }
  })

  // Permite saber si el voto quedó registrado después de un corte de conexión.
  app.post<{ Body: { permiso: string } }>(
    '/estado', { schema: { body: objeto({ permiso: PERMISO }) } },
    async ({ body }) => ({ comprobante: await registrado(await validarPermiso(body.permiso)) }))

  app.post<{ Body: { permiso: string; voto: Voto } }>(
    '/votos', { schema: { body: objeto({ permiso: PERMISO, voto: VOTO }) } },
    async ({ body: { permiso, voto } }) => {
      const p = await validarPermiso(permiso)
      const codigo = comprobante(voto)
      const yaVoto = (previo: string) => {
        // Reenviar el mismo voto cifrado es un reintento, no un segundo voto.
        if (previo === codigo) return { comprobante: codigo }
        throw new Aviso(409, 'Ya votaste en esta consulta. Tu primer voto es el que vale.', 'ya-voto')
      }
      const previo = await registrado(p)
      if (previo) return yaVoto(previo)

      const { consulta } = await buscar(p.consulta)
      if (voto.id !== p.seudonimo || !(await verificarVoto(consulta, voto)))
        throw new Aviso(422, 'El voto llegó dañado y no se registró. Probá de nuevo.')
      // La clave primaria garantiza un solo voto aunque lleguen dos pedidos a la vez.
      const filas = await bd.consultar(
        `INSERT INTO votos (consulta_id, seudonimo, comprobante, voto)
         SELECT id, $2, $3, $4::jsonb FROM consultas WHERE id = $1 AND abierta FOR SHARE
         ON CONFLICT (consulta_id, seudonimo) DO NOTHING RETURNING 1`,
        [p.consulta, p.seudonimo, codigo, JSON.stringify(voto)])
      if (filas.length) return { comprobante: codigo }
      const ganador = await registrado(p)
      if (ganador) return yaVoto(ganador)
      throw new Aviso(409, 'La consulta ya cerró.', 'cerrada')
    })
}
