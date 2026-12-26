import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createHash, type KeyObject } from 'node:crypto'
import {
  comprobante, verificarConsulta, verificarVoto, type Consulta, type ParteApertura, type Voto,
} from '@appvotar/cripto'
import type { Bd } from '../bd.ts'
import { Aviso, configurar, objeto, texto } from '../http.ts'
import { leerPermiso, type Permiso } from '../permisos.ts'
import { armarBloques, bloquesParaCustodio, leerResultados, recibirParte, votosDelBloque } from './escrutinio.ts'

export type OpcionesVotacion = { bd: Bd; clavePermisos: KeyObject; maximoPorMinuto?: number }

// Sin fechas, IP ni datos personales. "orden" existe solo para armar los bloques.
const ESQUEMA = `
CREATE TABLE IF NOT EXISTS consultas (
  id text PRIMARY KEY,
  numero bigint GENERATED ALWAYS AS IDENTITY,
  datos jsonb NOT NULL,
  abierta boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS votos (
  consulta_id text NOT NULL REFERENCES consultas,
  seudonimo text NOT NULL,
  orden bigint GENERATED ALWAYS AS IDENTITY,
  comprobante text NOT NULL,
  voto jsonb NOT NULL,
  bloque int, -- Se asigna una sola vez. Vacío: todavía espera su bloque.
  PRIMARY KEY (consulta_id, seudonimo)
);
CREATE INDEX IF NOT EXISTS votos_por_bloque ON votos (consulta_id, bloque, orden);
CREATE TABLE IF NOT EXISTS bloques (
  consulta_id text NOT NULL REFERENCES consultas,
  numero int NOT NULL,
  cantidad int NOT NULL,
  resultado jsonb,
  PRIMARY KEY (consulta_id, numero)
);
CREATE TABLE IF NOT EXISTS custodios (
  consulta_id text NOT NULL REFERENCES consultas,
  numero int NOT NULL,
  ficha_hash text NOT NULL UNIQUE,
  PRIMARY KEY (consulta_id, numero)
);
CREATE TABLE IF NOT EXISTS partes (
  consulta_id text NOT NULL,
  bloque int NOT NULL,
  custodio int NOT NULL,
  parte jsonb NOT NULL,
  PRIMARY KEY (consulta_id, bloque, custodio),
  FOREIGN KEY (consulta_id, bloque) REFERENCES bloques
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
const PARTE = objeto({
  custodio: { type: 'integer' },
  apertura: HEX,
  valores: lista(objeto({ parte: objeto({ index: { type: 'integer' }, value: HEX }), prueba: PRUEBA }), 1000),
})
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export const prepararVotacion = (bd: Bd) => bd.ejecutar(ESQUEMA)

/** `fichas`: la credencial de acceso de cada custodio, en orden. Solo se guarda su hash. */
export async function publicarConsulta(bd: Bd, consulta: Consulta, fichas: readonly string[]): Promise<void> {
  await verificarConsulta(consulta)
  const { id, custodios } = consulta.config
  if (fichas.length !== custodios) throw new Error('Falta la credencial de algún custodio')
  await bd.transaccion(async (q) => {
    await q.consultar('INSERT INTO consultas (id, datos) VALUES ($1, $2)', [id, JSON.stringify(consulta)])
    for (const [i, ficha] of fichas.entries())
      await q.consultar('INSERT INTO custodios (consulta_id, numero, ficha_hash) VALUES ($1, $2, $3)', [id, i + 1, sha(ficha)])
  })
}

export async function buscarConsulta(bd: Bd, id: string): Promise<{ consulta: Consulta; abierta: boolean }> {
  const [c] = await bd.consultar('SELECT datos, abierta FROM consultas WHERE id = $1', [id])
  if (!c) throw new Aviso(404, 'No encontramos esa consulta.')
  return { consulta: c.datos, abierta: c.abierta }
}

/** Verifica y guarda un voto. Devuelve false si la persona ya había votado o la consulta cerró. */
export async function guardarVoto(bd: Bd, consulta: Consulta, seudonimo: string, voto: Voto): Promise<boolean> {
  if (voto.id !== seudonimo || !(await verificarVoto(consulta, voto)))
    throw new Aviso(422, 'El voto llegó dañado y no se registró. Probá de nuevo.')
  // La clave primaria garantiza un solo voto aunque lleguen dos pedidos a la vez.
  // FOR SHARE hace que el armado de bloques y el cierre esperen a los votos en curso.
  const filas = await bd.consultar(
    `INSERT INTO votos (consulta_id, seudonimo, comprobante, voto)
     SELECT id, $2, $3, $4::jsonb FROM consultas WHERE id = $1 AND abierta FOR SHARE
     ON CONFLICT (consulta_id, seudonimo) DO NOTHING RETURNING 1`,
    [consulta.config.id, seudonimo, comprobante(voto), JSON.stringify(voto)])
  if (!filas.length) return false
  // El voto ya está a salvo: si esto falla, los bloques se arman con el próximo voto o al cierre.
  await armarBloques(bd, consulta).catch((e) => console.error('No se pudieron armar bloques', e?.code ?? e?.name))
  return true
}

export async function servicioVotacion(app: FastifyInstance, o: OpcionesVotacion): Promise<void> {
  const { bd } = o
  await configurar(app, o.maximoPorMinuto ?? 60)
  await prepararVotacion(bd)

  const buscar = (id: string) => buscarConsulta(bd, id)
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
    (await bd.consultar('SELECT datos, abierta FROM consultas ORDER BY abierta DESC, numero DESC')).map((c) => {
      const { id, titulo, descripcion, organizador } = (c.datos as Consulta).config
      return { id, titulo, descripcion, organizador, abierta: c.abierta }
    }))

  app.get<{ Params: { id: string } }>('/consultas/:id', async ({ params }) => buscar(params.id))

  app.get<{ Params: { id: string } }>('/consultas/:id/resultados', async ({ params }) => {
    const { consulta, abierta } = await buscar(params.id)
    return leerResultados(bd, consulta, abierta)
  })

  // Se publica por bloques, en orden alfabético y con el total redondeado al bloque:
  // así la lista no revela cuándo entró cada voto.
  app.get<{ Params: { id: string } }>('/consultas/:id/comprobantes', async ({ params }) => {
    await buscar(params.id)
    const filas = await bd.consultar(
      'SELECT comprobante FROM votos WHERE consulta_id = $1 AND bloque IS NOT NULL ORDER BY comprobante', [params.id])
    return { comprobantes: filas.map((f) => f.comprobante as string) }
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
      if (await guardarVoto(bd, consulta, p.seudonimo, voto)) return { comprobante: codigo }
      const ganador = await registrado(p)
      if (ganador) return yaVoto(ganador)
      throw new Aviso(409, 'La consulta ya cerró.', 'cerrada')
    })

  // --- Custodios. La credencial da acceso a los votos cifrados; abrirlos exige además la clave.
  const custodioActual = async (pedido: FastifyRequest) => {
    const ficha = /^Bearer (\S{1,100})$/.exec(pedido.headers.authorization ?? '')?.[1]
    const [c] = ficha
      ? await bd.consultar('SELECT consulta_id, numero FROM custodios WHERE ficha_hash = $1', [sha(ficha)])
      : []
    if (!c) throw new Aviso(401, 'Credencial de custodio inválida.')
    return { numero: c.numero as number, consulta: (await buscar(c.consulta_id)).consulta }
  }
  const numeroDeBloque = (s: string) => {
    if (!/^[1-9]\d{0,8}$/.test(s)) throw new Aviso(404, 'No encontramos ese bloque.')
    return Number(s)
  }

  app.get('/custodio/bloques', async (pedido) => {
    const c = await custodioActual(pedido)
    return bloquesParaCustodio(bd, c.consulta, c.numero)
  })
  app.get<{ Params: { n: string } }>('/custodio/bloques/:n', async (pedido) => {
    const c = await custodioActual(pedido)
    return { votos: await votosDelBloque(bd, c.consulta, numeroDeBloque(pedido.params.n)) }
  })
  app.post<{ Params: { n: string }; Body: ParteApertura }>(
    '/custodio/bloques/:n', { schema: { body: PARTE } }, async (pedido) => {
      const c = await custodioActual(pedido)
      if (pedido.body.custodio !== c.numero) throw new Aviso(422, 'La parte no corresponde a este custodio.')
      return { abierto: await recibirParte(bd, c.consulta, numeroDeBloque(pedido.params.n), pedido.body) }
    })
}
