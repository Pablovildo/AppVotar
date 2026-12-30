import cookie from '@fastify/cookie'
import { DIMENSIONES, EN_BLANCO, huella, type ConfigConsulta, type Dimension, type Requisitos } from '@appvotar/cripto'
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { randomBytes } from 'node:crypto'
import type { Bd } from '../bd.ts'
import { Aviso, configurar, objeto, texto } from '../http.ts'
import {
  borrarBorrador, cancelar, FASE, guardarBorrador, nuevoId, pedirClaves, prepararVotacion, publicar, sha, volverABorrador, type Invitacion,
} from '../votacion/consultas.ts'
import { anotar, ESQUEMA_AUDITORIA, leerAuditoria } from './auditoria.ts'

export type OpcionesAdmin = {
  bd: Bd
  /** Dirección exacta de la aplicación. Las passkeys solo funcionan ahí: eso frena las páginas falsas. */
  origen: string
  /** Dirección del servicio de votación, si la página está en otro servidor. Ahí se conecta la herramienta del custodio. */
  origenServicio?: string
  cookieSegura: boolean
  maximoPorMinuto?: number
  /** Clave pública del servicio de identidad: queda fija en cada consulta. */
  habilita: string
  /** Solo demo: permite que el panel haga el papel de los custodios. */
  alInvitar?(consulta: string, invitaciones: Invitacion[]): void
}

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS administradores (
  id text PRIMARY KEY,
  nombre text NOT NULL UNIQUE,
  credencial_id text NOT NULL UNIQUE,
  clave_publica text NOT NULL,
  contador bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS altas_admin (ficha_hash text PRIMARY KEY, vence timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS desafios (
  id text PRIMARY KEY, desafio text NOT NULL, admin_id text, nombre text, alta_hash text, vence timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS sesiones_admin (
  ficha_hash text PRIMARY KEY, admin_id text NOT NULL REFERENCES administradores ON DELETE CASCADE, vence timestamptz NOT NULL
);${ESQUEMA_AUDITORIA}`

const COOKIE = 'admin'
const nuevaFicha = () => randomBytes(32).toString('base64url')
const lista = (items: object, minItems: number, maxItems: number) => ({ type: 'array', items, minItems, maxItems })
const LINEA = texto(200, { pattern: '\\S' })
const FORMULARIO = objeto({
  titulo: LINEA,
  descripcion: texto(2000, { pattern: '\\S' }),
  organizador: LINEA,
  preguntas: lista(objeto({ texto: LINEA, opciones: lista(LINEA, 2, 20) }), 1, 10),
  ordenAleatorio: { type: 'boolean' },
  abre: texto(24), cierra: texto(24),
  requisitos: objeto({
    edadMinima: { type: 'integer' },
    lugares: lista(objeto({ provincia: LINEA, ciudad: { type: 'string', maxLength: 200 } }), 0, 100),
  }),
  tamanioBloque: { type: 'integer', maximum: 1_000_000 },
  desagregacion: objeto({ dimensiones: lista({ enum: DIMENSIONES }, 0, 4), minimo: { type: 'integer', maximum: 1_000_000 } }),
  nombresCustodios: lista(LINEA, 3, 9),
  umbral: { type: 'integer' },
  avales: { type: 'integer' },
})
type Formulario = {
  titulo: string; descripcion: string; organizador: string
  preguntas: { texto: string; opciones: string[] }[]
  ordenAleatorio: boolean; abre: string; cierra: string; requisitos: Requisitos
  desagregacion: { dimensiones: Dimension[]; minimo: number }
  tamanioBloque: number; nombresCustodios: string[]; umbral: number; avales: number
}

const armarConfig = (id: string, f: Formulario, habilita: string): ConfigConsulta => ({
  id,
  titulo: f.titulo.trim(),
  descripcion: f.descripcion.trim(),
  organizador: f.organizador.trim(),
  preguntas: f.preguntas.map((p, i) => ({
    id: `p${i + 1}`, texto: p.texto.trim(), opciones: [...p.opciones.map((x) => x.trim()), EN_BLANCO],
  })),
  ordenAleatorio: f.ordenAleatorio,
  abre: f.abre,
  cierra: f.cierra,
  requisitos: {
    edadMinima: f.requisitos.edadMinima,
    lugares: f.requisitos.lugares.map((l) => ({ provincia: l.provincia.trim(), ciudad: l.ciudad.trim() })),
  },
  tamanioBloque: f.tamanioBloque,
  desagregacion: { dimensiones: DIMENSIONES.filter((d) => f.desagregacion.dimensiones.includes(d)), minimo: f.desagregacion.minimo },
  custodios: f.nombresCustodios.length,
  nombresCustodios: f.nombresCustodios.map((n) => n.trim()),
  umbral: f.umbral,
  avales: f.avales,
  habilita,
})

export async function prepararAdmin(bd: Bd): Promise<void> {
  await prepararVotacion(bd)
  await bd.ejecutar(ESQUEMA)
}

/** Enlace de un solo uso para registrar un administrador. Vence en 24 horas. */
export async function crearAlta(bd: Pick<Bd, 'consultar'>, origen: string): Promise<string> {
  const ficha = nuevaFicha()
  await bd.consultar(`INSERT INTO altas_admin (ficha_hash, vence) VALUES ($1, now() + interval '24 hours')`, [sha(ficha)])
  return `${origen}/#alta-admin=${ficha}`
}

/** Quien tiene la sesión de administrador abierta. */
export async function administradorActual(bd: Pick<Bd, 'consultar'>, pedido: FastifyRequest): Promise<{ id: string; nombre: string }> {
  const ficha = pedido.cookies[COOKIE]
  const [a] = ficha
    ? await bd.consultar(
        'SELECT a.id, a.nombre FROM sesiones_admin s JOIN administradores a ON a.id = s.admin_id WHERE s.ficha_hash = $1 AND s.vence > now()',
        [sha(ficha)])
    : []
  if (!a) throw new Aviso(401, 'Tu sesión terminó. Volvé a ingresar.', 'sin-sesion')
  return a as { id: string; nombre: string }
}

export async function servicioAdmin(app: FastifyInstance, o: OpcionesAdmin): Promise<void> {
  const { bd } = o
  const rpID = new URL(o.origen).hostname
  await configurar(app, o.maximoPorMinuto ?? 60)
  await app.register(cookie)
  await prepararAdmin(bd)

  const reloj = setInterval(() => void (async () => {
    for (const t of ['altas_admin', 'desafios', 'sesiones_admin']) await bd.consultar(`DELETE FROM ${t} WHERE vence < now()`)
  })().catch(() => {}), 10 * 60_000).unref()
  app.addHook('onClose', async () => clearInterval(reloj))

  const actual = (pedido: FastifyRequest) => administradorActual(bd, pedido)
  const abrirSesion = async (q: Pick<Bd, 'consultar'>, respuesta: FastifyReply, adminId: string) => {
    const ficha = nuevaFicha()
    await q.consultar(`INSERT INTO sesiones_admin (ficha_hash, admin_id, vence) VALUES ($1, $2, now() + interval '1 hour')`, [sha(ficha), adminId])
    respuesta.setCookie(COOKIE, ficha, { httpOnly: true, sameSite: 'strict', secure: o.cookieSegura, path: '/api/admin', maxAge: 3600 })
  }
  const guardarDesafio = async (desafio: string, d: { adminId?: string; nombre?: string; altaHash?: string } = {}) => {
    const id = nuevaFicha()
    await bd.consultar(
      `INSERT INTO desafios (id, desafio, admin_id, nombre, alta_hash, vence) VALUES ($1, $2, $3, $4, $5, now() + interval '5 minutes')`,
      [id, desafio, d.adminId ?? null, d.nombre ?? null, d.altaHash ?? null])
    return id
  }
  /** Se borra al leerlo: cada desafío sirve una sola vez. */
  const usarDesafio = async (id: string) => {
    const [d] = await bd.consultar('DELETE FROM desafios WHERE id = $1 AND vence > now() RETURNING *', [id])
    if (!d) throw new Aviso(410, 'Pasó demasiado tiempo. Probá de nuevo.')
    return d
  }
  const RESPUESTA = objeto({ desafio: texto(64), respuesta: { type: 'object' } })
  const comprobar = async <T extends { verified: boolean }>(f: () => Promise<T>): Promise<T> => {
    const r = await f().catch(() => null)
    if (!r?.verified) throw new Aviso(401, 'No pudimos comprobar tu passkey.')
    return r
  }

  app.post<{ Body: { alta: string; nombre: string } }>(
    '/alta/opciones', { schema: { body: objeto({ alta: texto(64), nombre: texto(80, { pattern: '\\S' }) }) } },
    async ({ body }) => {
      const altaHash = sha(body.alta)
      const nombre = body.nombre.trim()
      if (!(await bd.consultar('SELECT 1 FROM altas_admin WHERE ficha_hash = $1 AND vence > now()', [altaHash])).length)
        throw new Aviso(410, 'El enlace ya se usó o venció. Pedí uno nuevo.')
      if ((await bd.consultar('SELECT 1 FROM administradores WHERE lower(nombre) = lower($1)', [nombre])).length)
        throw new Aviso(409, 'Ya hay un administrador con ese nombre.')
      const adminId = randomBytes(16).toString('base64url')
      const opciones = await generateRegistrationOptions({
        rpName: 'AppVotar', rpID, userName: nombre, userID: new Uint8Array(Buffer.from(adminId, 'base64url')),
        attestationType: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      })
      return { opciones, desafio: await guardarDesafio(opciones.challenge, { adminId, nombre, altaHash }) }
    })

  app.post<{ Body: { desafio: string; respuesta: RegistrationResponseJSON } }>(
    '/alta', { schema: { body: RESPUESTA } }, async ({ body }, respuesta) => {
      const d = await usarDesafio(body.desafio)
      if (!d.alta_hash) throw new Aviso(422, 'Revisá los datos ingresados.')
      const { registrationInfo } = await comprobar(() => verifyRegistrationResponse({
        response: body.respuesta, expectedChallenge: d.desafio, expectedOrigin: o.origen, expectedRPID: rpID, requireUserVerification: true,
      }))
      const c = registrationInfo!.credential
      await bd.transaccion(async (q) => {
        if (!(await q.consultar('DELETE FROM altas_admin WHERE ficha_hash = $1 AND vence > now() RETURNING 1', [d.alta_hash])).length)
          throw new Aviso(410, 'El enlace ya se usó o venció. Pedí uno nuevo.')
        await q.consultar('INSERT INTO administradores (id, nombre, credencial_id, clave_publica, contador) VALUES ($1, $2, $3, $4, $5)',
          [d.admin_id, d.nombre, c.id, Buffer.from(c.publicKey).toString('base64url'), c.counter])
        await anotar(q, d.nombre, 'Alta de administrador', d.nombre)
        await abrirSesion(q, respuesta, d.admin_id)
      })
      return { nombre: d.nombre }
    })

  app.post('/ingreso/opciones', async () => {
    const opciones = await generateAuthenticationOptions({ rpID, userVerification: 'required' })
    return { opciones, desafio: await guardarDesafio(opciones.challenge) }
  })

  app.post<{ Body: { desafio: string; respuesta: AuthenticationResponseJSON } }>(
    '/ingreso', { schema: { body: RESPUESTA } }, async ({ body }, respuesta) => {
      const d = await usarDesafio(body.desafio)
      const [a] = await bd.consultar('SELECT * FROM administradores WHERE credencial_id = $1', [String(body.respuesta.id)])
      if (!a || d.alta_hash) throw new Aviso(401, 'No pudimos comprobar tu passkey.')
      const { authenticationInfo } = await comprobar(() => verifyAuthenticationResponse({
        response: body.respuesta, expectedChallenge: d.desafio, expectedOrigin: o.origen, expectedRPID: rpID, requireUserVerification: true,
        credential: { id: a.credencial_id, publicKey: new Uint8Array(Buffer.from(a.clave_publica, 'base64url')), counter: Number(a.contador) },
      }))
      await bd.transaccion(async (q) => {
        await q.consultar('UPDATE administradores SET contador = $2 WHERE id = $1', [a.id, authenticationInfo.newCounter])
        await anotar(q, a.nombre, 'Ingreso', '')
        await abrirSesion(q, respuesta, a.id)
      })
      return { nombre: a.nombre }
    })

  app.get('/sesion', async (pedido) => ({ nombre: await actual(pedido).then((a) => a.nombre, () => null) }))
  app.post('/salir', async (pedido, respuesta) => {
    const ficha = pedido.cookies[COOKIE]
    if (ficha) await bd.consultar('DELETE FROM sesiones_admin WHERE ficha_hash = $1', [sha(ficha)])
    respuesta.clearCookie(COOKIE, { path: '/api/admin' })
    return {}
  })

  /** Exige sesión, y deja la acción y su registro en una misma transacción. */
  const accion = async <T>(pedido: FastifyRequest, nombre: string, f: (q: Pick<Bd, 'consultar'>) => Promise<[detalle: string, r: T]>) => {
    const { nombre: quien } = await actual(pedido)
    return bd.transaccion(async (q) => {
      const [detalle, r] = await f(q)
      await anotar(q, quien, nombre, detalle)
      return r
    })
  }
  type ConId = { Params: { id: string } }

  app.get('/consultas', async (pedido) => {
    await actual(pedido)
    return bd.consultar(`SELECT id, config->>'titulo' AS titulo, estado, ${FASE} AS fase FROM consultas ORDER BY numero DESC`)
  })
  app.get<ConId>('/consultas/:id', async (pedido) => {
    await actual(pedido)
    const [c] = await bd.consultar(
      `SELECT id, config, estado, motivo, datos->>'huella' AS huella, ${FASE} AS fase FROM consultas WHERE id = $1`, [pedido.params.id])
    if (!c) throw new Aviso(404, 'No encontramos esa consulta.')
    const custodios = await bd.consultar(
      'SELECT numero, nombre, aporte IS NOT NULL AS clave, sobres IS NOT NULL AS comparo, confirmo FROM custodios WHERE consulta_id = $1 ORDER BY numero',
      [c.id])
    return { ...c, custodios }
  })
  app.post<{ Body: Formulario }>('/consultas', { schema: { body: FORMULARIO } }, (pedido) =>
    accion(pedido, 'Crear borrador', async (q) => {
      const config = armarConfig(nuevoId(), pedido.body, o.habilita)
      await guardarBorrador(q, config)
      return [`${config.id} ${huella(config)}`, { id: config.id }]
    }))
  app.put<ConId & { Body: Formulario }>('/consultas/:id', { schema: { body: FORMULARIO } }, (pedido) =>
    accion(pedido, 'Modificar borrador', async (q) => {
      const { id } = pedido.params
      if (!(await q.consultar('SELECT 1 FROM consultas WHERE id = $1', [id])).length) throw new Aviso(404, 'No encontramos esa consulta.')
      const config = armarConfig(id, pedido.body, o.habilita)
      await guardarBorrador(q, config)
      return [`${id} ${huella(config)}`, { id }]
    }))
  app.delete<ConId>('/consultas/:id', (pedido) =>
    accion(pedido, 'Borrar borrador', async (q) => {
      await borrarBorrador(q, pedido.params.id)
      return [pedido.params.id, {}]
    }))
  app.post<ConId>('/consultas/:id/claves', async (pedido) => {
    const { id } = pedido.params
    const invitaciones = await accion(pedido, 'Invitar custodios', async (q) => {
      const r = await pedirClaves(q, id)
      return [`${id}: ${r.map((c) => c.nombre).join(', ')}`, r]
    })
    o.alInvitar?.(id, invitaciones)
    return invitaciones.map(({ numero, nombre, invitacion }) => ({ numero, nombre, enlace: `${o.origen}/#custodio=${invitacion}${o.origenServicio ? `&servidor=${o.origenServicio}` : ''}` }))
  })
  app.post<ConId>('/consultas/:id/borrador', (pedido) =>
    accion(pedido, 'Volver a borrador', async (q) => {
      await volverABorrador(q, pedido.params.id)
      return [pedido.params.id, {}]
    }))
  app.post<ConId>('/consultas/:id/publicar', (pedido) =>
    accion(pedido, 'Publicar', async (q) => [`${pedido.params.id} ${(await publicar(q, pedido.params.id)).huella}`, {}]))
  app.post<ConId & { Body: { motivo: string } }>(
    '/consultas/:id/cancelar', { schema: { body: objeto({ motivo: texto(500, { pattern: '\\S' }) }) } }, (pedido) =>
      accion(pedido, 'Cancelar', async (q) => {
        await cancelar(q, pedido.params.id, pedido.body.motivo.trim())
        return [`${pedido.params.id}: ${pedido.body.motivo.trim()}`, {}]
      }))

  app.post('/altas', (pedido) => accion(pedido, 'Invitar administrador', async (q) => ['', { enlace: await crearAlta(q, o.origen) }]))
  app.get('/auditoria', async (pedido) => {
    await actual(pedido)
    return leerAuditoria(bd)
  })
}
