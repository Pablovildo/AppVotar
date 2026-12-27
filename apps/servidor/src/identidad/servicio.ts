import cookie from '@fastify/cookie'
import { hash, verify } from '@node-rs/argon2'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual, type KeyObject } from 'node:crypto'
import { codigoDePersona, huella, type Consulta, type Registro, type Requisitos, type Tabla } from '@appvotar/cripto'
import { borrarRastros, DIAS_DE_RECLAMO, esRepetido, type Bd } from '../bd.ts'
import { Aviso, configurar, objeto, texto } from '../http.ts'
import { clavePublicaHex, firmarPermiso, firmarRegistro, habilitar } from '../permisos.ts'
import { armarTablas, plano, type Votante } from './grupos.ts'
import { abrirInvitacion, emailDe, ESQUEMA_INVITACIONES } from './invitaciones.ts'
import type { Persona, VerificadorIdentidad } from './verificador.ts'

/** `cerrada`: ya nadie más puede ser habilitado. Puede tardar un poco más que la hora de cierre. */
export type ConsultaVista = { consulta: Consulta; abierta: boolean; cerrada: boolean }

export type OpcionesIdentidad = {
  bd: Bd
  verificador: VerificadorIdentidad
  claveDni: Buffer
  claveSeudonimos: Buffer
  claveFirma: KeyObject
  enviarCodigo(email: string, codigo: string): Promise<void>
  /** Solo demo: devuelve el código en la respuesta para mostrarlo como "email simulado". */
  mostrarCodigo: boolean
  cookieSegura: boolean
  /** Solo ensayo: la identidad sale de la invitación y no se acepta ningún dato propio. */
  soloInvitados?: boolean
  /** Dato público de la consulta. Este servicio no accede a la base de votación. */
  leerConsulta(consulta: string): Promise<ConsultaVista | null>
  /** Con los servicios separados: comprueba quién pide los grupos y devuelve la huella de lo que firmó. */
  leerPedido?(permiso: string): Promise<string>
  maximoPorMinuto?: number
}

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS cuentas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dni_hmac text NOT NULL UNIQUE,
  email text NOT NULL UNIQUE,
  clave_hash text NOT NULL,
  sexo text NOT NULL, nacimiento text NOT NULL, ciudad text NOT NULL, provincia text NOT NULL
);
CREATE TABLE IF NOT EXISTS sesiones (
  ficha_hash text PRIMARY KEY,
  cuenta_id bigint NOT NULL REFERENCES cuentas ON DELETE CASCADE,
  vence timestamptz NOT NULL
);
-- Altas e ingresos a medio terminar. Se borran al completarse o vencer.
CREATE TABLE IF NOT EXISTS tramites (
  ficha_hash text PRIMARY KEY,
  dni_hmac text,
  persona jsonb,
  cuenta_id bigint REFERENCES cuentas ON DELETE CASCADE,
  email text, clave_hash text, codigo_hash text,
  envios int NOT NULL DEFAULT 0,
  intentos int NOT NULL DEFAULT 0,
  vence timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sesiones_de_cuenta ON sesiones (cuenta_id);
CREATE INDEX IF NOT EXISTS sesiones_vencidas ON sesiones (vence);
CREATE INDEX IF NOT EXISTS tramites_de_cuenta ON tramites (cuenta_id);
CREATE INDEX IF NOT EXISTS tramites_vencidos ON tramites (vence);
CREATE TABLE IF NOT EXISTS tablas_entregadas (consulta_id text PRIMARY KEY, lista text NOT NULL);
-- A quién se habilitó para votar. Sin hora. Al cierre se publica cuántas personas son.
CREATE TABLE IF NOT EXISTS habilitados (
  consulta_id text NOT NULL,
  seudonimo text NOT NULL,
  PRIMARY KEY (consulta_id, seudonimo)
);
ALTER TABLE habilitados ADD COLUMN IF NOT EXISTS mezclado boolean NOT NULL DEFAULT false; -- Ver mezclarHabilitados.
ALTER TABLE habilitados ALTER COLUMN seudonimo SET STATISTICS 0; -- Sin muestras aparte: sobrevivirían al borrado.
-- Con los servicios separados: la consulta tal como se vio la primera vez.
CREATE TABLE IF NOT EXISTS consultas_vistas (id text PRIMARY KEY, consulta jsonb NOT NULL);`

const COOKIE = 'sesion'
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const hmac = (clave: Buffer, s: string) => createHmac('sha256', clave).update(s).digest('hex')
/** Sale del DNI y no de la cuenta: rehacer la cuenta no da un segundo voto. */
export const seudonimoDe = (clave: Buffer, dniHmac: string, consulta: string) => hmac(clave, JSON.stringify([dniHmac, consulta]))
const nuevaFicha = () => randomBytes(32).toString('base64url')
const normalizar = (email: string) => email.trim().toLowerCase()
const EMAIL = texto(254, { pattern: '^\\s*[^\\s@]+@[^\\s@]+\\.[^\\s@]+\\s*$' })
const CLAVE = texto(128, { minLength: 10 })
const FICHA = texto(64)

const edad = (nacimiento: string, hoy = new Date()) => {
  const [a, m, d] = nacimiento.split('-').map(Number) as [number, number, number]
  const cumplio = hoy.getUTCMonth() + 1 > m || (hoy.getUTCMonth() + 1 === m && hoy.getUTCDate() >= d)
  return hoy.getUTCFullYear() - a - (cumplio ? 0 : 1)
}

export function motivoDeRechazo(r: Requisitos, p: Pick<Persona, 'nacimiento' | 'ciudad' | 'provincia'>): string | null {
  if (edad(p.nacimiento) < r.edadMinima) return `Esta consulta es para personas de ${r.edadMinima} años o más.`
  const vive = r.lugares.some((l) => plano(l.provincia) === plano(p.provincia) && (!l.ciudad || plano(l.ciudad) === plano(p.ciudad)))
  if (r.lugares.length && !vive)
    return `Esta consulta es para quienes tienen domicilio en ${r.lugares.map((l) => (l.ciudad ? `${l.ciudad} (${l.provincia})` : l.provincia)).join(', ')}.`
  return null
}

const leerHabilitados = async (bd: Bd, id: string): Promise<string[]> =>
  (await bd.consultar('SELECT seudonimo FROM habilitados WHERE consulta_id = $1', [id])).map((f) => f.seudonimo)

export const anotarHabilitado = async (bd: Pick<Bd, 'consultar'>, id: string, seudonimo: string): Promise<void> =>
  void (await bd.consultar('INSERT INTO habilitados (consulta_id, seudonimo) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, seudonimo]))

/**
 * PostgreSQL numera cada escritura, y ese número dice en qué orden pidió votar cada persona. Por eso las filas nuevas
 * se vuelven a escribir en tandas de 50 o más, juntas y al azar. Cuando una consulta termina, se mezclan las que falten
 * y se borran los rastros. `todas`: para hacer una copia de seguridad.
 */
export async function mezclarHabilitados(bd: Bd, todas = false): Promise<void> {
  const [f] = await bd.consultar(
    `SELECT count(*)::int AS nuevas, coalesce(bool_or((c.consulta->'config'->>'cierra')::timestamptz + interval '1 minute' < now()), false) AS terminada
     FROM habilitados h LEFT JOIN consultas_vistas c ON c.id = h.consulta_id WHERE NOT mezclado`)
  const { nuevas, terminada } = f as { nuevas: number; terminada: boolean }
  if (!nuevas || (nuevas < 50 && !terminada && !todas)) return
  await bd.consultar(
    `WITH sacadas AS (DELETE FROM habilitados WHERE NOT mezclado RETURNING *)
     INSERT INTO habilitados (consulta_id, seudonimo, mezclado) SELECT consulta_id, seudonimo, true FROM sacadas ORDER BY gen_random_uuid()`)
  if (terminada) await borrarRastros(bd, 'habilitados')
  else await bd.ejecutar('VACUUM habilitados')
}

/** Pasado el plazo de reclamos, borra quiénes votaron. El registro público queda en votación, sin nombres. */
export async function borrarHabilitados(bd: Bd): Promise<void> {
  const borradas = await bd.consultar(
    `DELETE FROM habilitados h USING consultas_vistas c WHERE c.id = h.consulta_id
       AND now() > (c.consulta->'config'->>'cierra')::timestamptz + $1 * interval '1 day' RETURNING 1`, [DIAS_DE_RECLAMO])
  if (borradas.length) await borrarRastros(bd, 'habilitados')
}

/** Solo después del cierre: antes diría cuánta gente está votando. */
export async function registroDe(o: Pick<OpcionesIdentidad, 'bd' | 'claveFirma'>, consulta: Consulta): Promise<Registro> {
  const personas = (await leerHabilitados(o.bd, consulta.config.id)).map((s) => codigoDePersona(consulta.huella, s)).sort()
  return firmarRegistro(o.claveFirma, consulta.huella, personas)
}

/**
 * Reparte a quienes votaron en grupos ya unidos: el dato exacto no sale de acá.
 * Responde una sola lista de votantes por consulta, para que nadie averigüe datos preguntando de a poco.
 */
export async function gruposDe(o: Pick<OpcionesIdentidad, 'bd' | 'claveSeudonimos'>, consulta: Consulta, seudonimos: readonly string[]): Promise<Tabla[]> {
  const { id, cierra, desagregacion } = consulta.config
  const habilitados = new Set(await leerHabilitados(o.bd, id))
  if (!seudonimos.every((s) => habilitados.has(s))) throw new Error('Hay votos de personas que no se habilitaron')
  const lista = huella([...seudonimos].sort())
  await o.bd.consultar('INSERT INTO tablas_entregadas (consulta_id, lista) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, lista])
  const [previa] = await o.bd.consultar('SELECT lista FROM tablas_entregadas WHERE consulta_id = $1', [id])
  if (previa!.lista !== lista) throw new Error('Ya se entregaron los grupos de otra lista de votantes')

  const votaron = new Set(seudonimos)
  const votantes: Votante[] = []
  for (const c of await o.bd.consultar('SELECT dni_hmac, sexo, nacimiento, ciudad, provincia FROM cuentas')) {
    const voto = seudonimoDe(o.claveSeudonimos, c.dni_hmac, id)
    if (votaron.has(voto)) votantes.push({ voto, sexo: c.sexo, edad: edad(c.nacimiento, new Date(cierra)), ciudad: c.ciudad, provincia: c.provincia })
  }
  if (votantes.length !== votaron.size) throw new Error('Hay votos sin cuenta')
  return armarTablas(desagregacion, votantes)
}

export async function servicioIdentidad(app: FastifyInstance, o: OpcionesIdentidad): Promise<void> {
  const { bd } = o
  await configurar(app, o.maximoPorMinuto ?? 60)
  await app.register(cookie)
  await bd.ejecutar(ESQUEMA + ESQUEMA_INVITACIONES)
  // Se compara contra esto cuando el email no existe, para tardar lo mismo.
  const claveFalsa = await hash(nuevaFicha())

  const limpiar = async () => {
    await bd.consultar('DELETE FROM tramites WHERE vence < now()')
    await bd.consultar('DELETE FROM sesiones WHERE vence < now()')
    await mezclarHabilitados(bd)
    await borrarHabilitados(bd)
  }
  const reloj = setInterval(() => void limpiar().catch(() => {}), 10 * 60_000).unref()
  app.addHook('onClose', async () => clearInterval(reloj))

  // Freno por email además de por IP. En memoria: alcanza para un solo proceso.
  const ingresos = new Map<string, { n: number; hasta: number }>()
  const frenar = (email: string) => {
    const ahora = Date.now()
    if (ingresos.size > 10_000) for (const [k, v] of ingresos) if (v.hasta < ahora) ingresos.delete(k)
    const clave = sha(email)
    const v = ingresos.get(clave)
    if (!v || v.hasta < ahora) return void ingresos.set(clave, { n: 1, hasta: ahora + 15 * 60_000 })
    if (++v.n > 10) throw new Aviso(429, 'Demasiados intentos con este email. Esperá 15 minutos.')
  }

  const cuentaActual = async (pedido: FastifyRequest) => {
    const ficha = pedido.cookies[COOKIE]
    const [cuenta] = ficha
      ? await bd.consultar(
          'SELECT c.* FROM sesiones s JOIN cuentas c ON c.id = s.cuenta_id WHERE s.ficha_hash = $1 AND s.vence > now()',
          [sha(ficha)])
      : []
    if (!cuenta) throw new Aviso(401, 'Tu sesión terminó. Volvé a ingresar.', 'sin-sesion')
    return cuenta
  }

  const nuevoCodigo = () => String(randomInt(1_000_000)).padStart(6, '0')
  const entregar = async (email: string, codigo: string) => {
    await o.enviarCodigo(email, codigo)
    return o.mostrarCodigo ? { emailSimulado: { para: email, codigo } } : {}
  }

  if (o.soloInvitados)
    app.post<{ Body: { invitacion: string } }>('/invitacion', { schema: { body: objeto({ invitacion: FICHA }) } },
      ({ body }) => abrirInvitacion(bd, body.invitacion))

  const DATO = o.soloInvitados ? { invitacion: FICHA } : { dni: texto(8, { pattern: '^\\d{7,8}$' }) }
  app.post<{ Body: { dni: string } | { invitacion: string } }>(
    '/verificacion', { schema: { body: objeto(DATO) } },
    async ({ body }) => {
      const numero = 'invitacion' in body ? (await abrirInvitacion(bd, body.invitacion)).dni : body.dni
      const r = await o.verificador.verificar(numero)
      if (!r.ok) throw new Aviso(422, r.motivo)
      const { nombre, ...persona } = r.persona
      const ficha = nuevaFicha()
      const dni = hmac(o.claveDni, numero)
      await bd.consultar(
        `INSERT INTO tramites (ficha_hash, dni_hmac, persona, email, vence) VALUES ($1, $2, $3, $4, now() + interval '20 minutes')`,
        [sha(ficha), dni, JSON.stringify(persona), o.soloInvitados ? emailDe(numero) : null])
      const existentes = await bd.consultar('SELECT 1 FROM cuentas WHERE dni_hmac = $1', [dni])
      return { ficha, nombre, yaTeniaCuenta: existentes.length > 0 }
    })

  // Sirve para crear la cuenta y también para recuperarla: en ambos casos se acaba de probar la identidad.
  app.post<{ Body: { ficha: string; email: string; clave: string } }>(
    '/cuenta', { schema: { body: objeto({ ficha: FICHA, email: EMAIL, clave: CLAVE }) } },
    async ({ body }) => {
      const codigo = nuevoCodigo()
      const email = normalizar(body.email)
      // Así nadie deja un email real por error ni ocupa el de otra invitación.
      const [propio] = o.soloInvitados ? await bd.consultar('SELECT email FROM tramites WHERE ficha_hash = $1', [sha(body.ficha)]) : []
      if (propio && propio.email !== email) throw new Aviso(422, 'En el ensayo se usa solo el email de prueba.')
      const filas = await bd.consultar(
        `UPDATE tramites SET email = $2, clave_hash = $3, codigo_hash = $4, envios = envios + 1, intentos = 0
         WHERE ficha_hash = $1 AND dni_hmac IS NOT NULL AND envios < 3 AND vence > now() RETURNING 1`,
        [sha(body.ficha), email, await hash(body.clave), sha(body.ficha + codigo)])
      if (!filas.length) throw new Aviso(410, 'La validación venció. Hacela de nuevo.', 'tramite-vencido')
      return entregar(email, codigo)
    })

  app.post<{ Body: { email: string; clave: string } }>(
    '/ingreso', { schema: { body: objeto({ email: EMAIL, clave: texto(128) }) } },
    async ({ body }) => {
      const email = normalizar(body.email)
      frenar(email)
      const [cuenta] = await bd.consultar('SELECT id, clave_hash FROM cuentas WHERE email = $1', [email])
      const correcta = await verify(cuenta?.clave_hash ?? claveFalsa, body.clave)
      if (!cuenta || !correcta) throw new Aviso(401, 'El email o la contraseña no coinciden.')
      const ficha = nuevaFicha()
      const codigo = nuevoCodigo()
      await bd.consultar(
        `INSERT INTO tramites (ficha_hash, cuenta_id, codigo_hash, vence) VALUES ($1, $2, $3, now() + interval '10 minutes')`,
        [sha(ficha), cuenta.id, sha(ficha + codigo)])
      return { ficha, ...(await entregar(email, codigo)) }
    })

  const abrirSesion = async (respuesta: FastifyReply, cuentaId: string, q: Pick<Bd, 'consultar'>) => {
    const ficha = nuevaFicha()
    // El vencimiento se redondea a la hora para no dejar escrito el momento exacto del ingreso.
    await q.consultar(
      `INSERT INTO sesiones (ficha_hash, cuenta_id, vence) VALUES ($1, $2, date_trunc('hour', now()) + interval '2 hours')`,
      [sha(ficha), cuentaId])
    respuesta.setCookie(COOKIE, ficha, {
      httpOnly: true, sameSite: 'strict', secure: o.cookieSegura, path: '/api/identidad', maxAge: 2 * 3600,
    })
  }

  app.post<{ Body: { ficha: string; codigo: string } }>(
    '/codigo', { schema: { body: objeto({ ficha: FICHA, codigo: texto(6, { pattern: '^\\d{6}$' }) }) } },
    async ({ body }, respuesta) => {
      const id = sha(body.ficha)
      // El intento se cuenta antes de comparar, para que pedidos simultáneos no lo esquiven.
      const [t] = await bd.consultar(
        `UPDATE tramites SET intentos = intentos + 1
         WHERE ficha_hash = $1 AND codigo_hash IS NOT NULL AND intentos < 5 AND vence > now() RETURNING *`, [id])
      if (!t) throw new Aviso(410, 'El código venció. Empezá de nuevo.', 'tramite-vencido')
      if (!timingSafeEqual(Buffer.from(sha(body.ficha + body.codigo)), Buffer.from(t.codigo_hash)))
        throw new Aviso(422, 'El código no es correcto.')

      try {
        await bd.transaccion(async (q) => {
          const usado = await q.consultar('DELETE FROM tramites WHERE ficha_hash = $1 AND codigo_hash = $2 RETURNING 1', [id, t.codigo_hash])
          if (!usado.length) throw new Aviso(410, 'El código ya se usó. Empezá de nuevo.', 'tramite-vencido')
          let cuentaId = t.cuenta_id
          if (t.dni_hmac) {
            const p = t.persona as Omit<Persona, 'nombre'>
            const [cuenta] = await q.consultar(
              `INSERT INTO cuentas (dni_hmac, email, clave_hash, sexo, nacimiento, ciudad, provincia)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (dni_hmac) DO UPDATE SET email = excluded.email, clave_hash = excluded.clave_hash,
                 sexo = excluded.sexo, nacimiento = excluded.nacimiento, ciudad = excluded.ciudad, provincia = excluded.provincia
               RETURNING id`,
              [t.dni_hmac, t.email, t.clave_hash, p.sexo, p.nacimiento, p.ciudad, p.provincia])
            cuentaId = cuenta!.id
            // Al recuperar una cuenta se echa a quien estuviera usándola.
            await q.consultar('DELETE FROM sesiones WHERE cuenta_id = $1', [cuentaId])
            await q.consultar('DELETE FROM tramites WHERE cuenta_id = $1', [cuentaId])
          }
          await abrirSesion(respuesta, cuentaId, q)
        })
      } catch (error) {
        // Recién acá, con el email ya comprobado, se puede decir que está en uso.
        if (esRepetido(error)) throw new Aviso(409, 'Ese email ya pertenece a otra cuenta. Usá uno distinto.', 'email-en-uso')
        throw error
      }
      return {}
    })

  app.get('/sesion', async (pedido) => {
    try {
      return { activa: true, email: (await cuentaActual(pedido)).email as string }
    } catch (error) {
      if (error instanceof Aviso) return { activa: false }
      throw error
    }
  })

  app.post('/salir', async (pedido, respuesta) => {
    const ficha = pedido.cookies[COOKIE]
    if (ficha) await bd.consultar('DELETE FROM sesiones WHERE ficha_hash = $1', [sha(ficha)])
    respuesta.clearCookie(COOKIE, { path: '/api/identidad' })
    return {}
  })

  app.post<{ Body: { consulta: string; clave?: string } }>(
    '/permiso', { schema: { body: { ...objeto({ consulta: texto(64), clave: texto(64, { pattern: '^[0-9a-f]{64}$' }) }), required: ['consulta'] } } },
    async (pedido) => {
      const cuenta = await cuentaActual(pedido)
      const vista = await o.leerConsulta(pedido.body.consulta)
      if (!vista) throw new Aviso(404, 'No encontramos esa consulta.')
      const { consulta } = vista
      const motivo = motivoDeRechazo(consulta.config.requisitos, cuenta as Pick<Persona, 'nacimiento' | 'ciudad' | 'provincia'>)
      if (motivo) throw new Aviso(403, motivo, 'no-habilitado')
      const seudonimo = seudonimoDe(o.claveSeudonimos, cuenta.dni_hmac, pedido.body.consulta)
      const { clave } = pedido.body
      if (clave) {
        if (!vista.abierta) throw new Aviso(409, 'La consulta no está recibiendo votos.', 'cerrada')
        // Se anota antes de firmar: no puede haber un voto habilitado que falte en el registro.
        await anotarHabilitado(bd, consulta.config.id, seudonimo)
      }
      return {
        seudonimo, permiso: await firmarPermiso(o.claveFirma, { consulta: pedido.body.consulta, seudonimo }),
        // Solo cuando la persona está por votar. Sirve únicamente a quien tenga la otra mitad de esa clave.
        ...(clave && { habilitacion: habilitar(o.claveFirma, consulta.huella, seudonimo, clave) }),
      }
    })

  app.get('/clave', async () => ({ publica: clavePublicaHex(o.claveFirma) }))

  const registros = new Map<string, Promise<string>>()
  app.get<{ Params: { id: string } }>('/registro/:id', async ({ params: { id } }, respuesta) => {
    const vista = await o.leerConsulta(id)
    if (!vista?.cerrada) throw new Aviso(404, 'El registro se publica cuando la consulta cierra.')
    // Sin la lista, firmaría un registro vacío.
    if (Date.now() > Date.parse(vista.consulta.config.cierra) + (DIAS_DE_RECLAMO * 24 - 1) * 3600_000)
      throw new Aviso(410, 'Terminó el plazo de reclamos. El registro sigue publicado junto a los resultados.')
    let r = registros.get(id)
    if (!r) {
      if (registros.size >= 20) registros.clear()
      registros.set(id, (r = registroDe(o, vista.consulta).then((x) => JSON.stringify(x))))
      r.catch(() => registros.delete(id))
    }
    return respuesta.type('application/json; charset=utf-8').send(await r)
  })

  const { leerPedido } = o
  if (leerPedido) {
    const firmados = new WeakMap<FastifyRequest, string>()
    app.post<{ Body: { consulta: string; seudonimos: string[] } }>('/grupos', {
      bodyLimit: 64 * 1024 * 1024,
      schema: { body: objeto({ consulta: texto(64), seudonimos: { type: 'array', items: texto(64), maxItems: 1_000_000 } }) },
      // La firma se comprueba antes de leer el cuerpo: un desconocido no puede mandar megas.
      onRequest: async (pedido) => {
        const permiso = /^Bearer (\S{1,1000})$/.exec(pedido.headers.authorization ?? '')?.[1] ?? ''
        await leerPedido(permiso).then((h) => firmados.set(pedido, h), () => {
          throw new Aviso(401, 'El pedido no está firmado por el servicio de votación.')
        })
      },
    }, async (pedido) => {
      if (firmados.get(pedido) !== huella(pedido.body)) throw new Aviso(401, 'La firma es de otro pedido.')
      const vista = await o.leerConsulta(pedido.body.consulta)
      if (!vista) throw new Aviso(404, 'No encontramos esa consulta.')
      if (!vista.cerrada) throw new Aviso(409, 'Los grupos se entregan cuando la consulta cierra.')
      return { tablas: await gruposDe(o, vista.consulta, pedido.body.seudonimos) }
    })
  }
}
