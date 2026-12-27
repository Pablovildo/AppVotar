import helmet from '@fastify/helmet'
import estaticos from '@fastify/static'
import { servicioAdmin, type OpcionesAdmin } from './admin/servicio.ts'
import { Aviso, crearFastify } from './http.ts'
import { gruposDe, registroDe, servicioIdentidad, type ConsultaVista, type OpcionesIdentidad } from './identidad/servicio.ts'
import { panelDemo, type OpcionesPanel } from './panel-demo.ts'
import { clavePublicaHex } from './permisos.ts'
import { buscarConsulta } from './votacion/consultas.ts'
import { servicioVotacion, type OpcionesVotacion } from './votacion/servicio.ts'

type Comunes = {
  proxies?: number
  ocultarDeBuscadores?: boolean
}
type Pagina = {
  web?: string
  /** Dirección del servicio de identidad, si la página le habla a otro servidor. */
  origenIdentidad?: string
}

async function base({ proxies, ocultarDeBuscadores, origenIdentidad }: Comunes & Pagina) {
  const app = crearFastify(proxies)
  if (ocultarDeBuscadores) app.addHook('onSend', async (_pedido, respuesta) => void respuesta.header('x-robots-tag', 'noindex'))
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], baseUri: ["'none'"], formAction: ["'none'"],
        frameAncestors: ["'none'"], objectSrc: ["'none'"], imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", ...(origenIdentidad ? [origenIdentidad] : [])],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
  })
  return app
}
type App = Awaited<ReturnType<typeof base>>

async function sumarVotacion(app: App, o: { votacion: OpcionesVotacion; admin: Omit<OpcionesAdmin, 'habilita'> } & Pagina) {
  await app.register(async (s) => servicioVotacion(s, o.votacion), { prefix: '/api/votacion' })
  await app.register(async (s) => servicioAdmin(s, { ...o.admin, habilita: clavePublicaHex(o.votacion.clavePermisos) }), { prefix: '/api/admin' })
  if (o.web) await app.register(estaticos, {
    root: o.web,
    preCompressed: true,
    // Los nombres de assets/ incluyen su contenido: nunca cambian. La página siempre se consulta, para recibir las versiones nuevas.
    setHeaders: (respuesta, ruta) =>
      void respuesta.header('cache-control', /[\\/]assets[\\/]/.test(ruta) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    cacheControl: false,
  })
}

/** Votos, administración y página. No tiene datos de personas ni la clave que las habilita. */
export async function crearAppVotacion(o: Comunes & Pagina & { votacion: OpcionesVotacion; admin: Omit<OpcionesAdmin, 'habilita'> }) {
  const app = await base(o)
  await sumarVotacion(app, o)
  return app
}

/** Cuentas y habilitaciones. No recibe votos. `origenWeb`: la única página que puede usarlo desde un navegador. */
export async function crearAppIdentidad(o: Comunes & { identidad: OpcionesIdentidad; origenWeb: string }) {
  const app = await base(o)
  app.addHook('onRequest', async (pedido, respuesta) => {
    const { origin } = pedido.headers
    if (origin === undefined) return // No es un navegador en otra página.
    if (origin !== o.origenWeb) return respuesta.code(403).send({ mensaje: 'Entrá desde la página de la votación.' })
    respuesta.header('access-control-allow-origin', o.origenWeb).header('access-control-allow-credentials', 'true').header('vary', 'Origin')
    if (pedido.method === 'OPTIONS')
      return respuesta.header('access-control-allow-methods', 'GET, POST').header('access-control-allow-headers', 'content-type')
        .header('access-control-max-age', '7200').code(204).send()
  })
  app.get('/', async (_pedido, respuesta) => respuesta.redirect(o.origenWeb))
  await app.register(async (s) => servicioIdentidad(s, o.identidad), { prefix: '/api/identidad' })
  return app
}

/** Demo: los dos servicios en un proceso. Aun así, no comparten base y se hablan solo por estas funciones. */
export async function crearApp(o: Comunes & Pagina & {
  identidad: Omit<OpcionesIdentidad, 'leerConsulta'>
  votacion: Omit<OpcionesVotacion, 'pedirGrupos' | 'pedirRegistro'>
  admin: Omit<OpcionesAdmin, 'habilita'>
  panel?: Omit<OpcionesPanel, 'pedirGrupos' | 'pedirRegistro'>
}) {
  const app = await base(o)
  const leerConsulta = (id: string): Promise<ConsultaVista | null> => buscarConsulta(o.votacion.bd, id).then(
    ({ consulta, fase }) => ({ consulta, abierta: fase === 'abierta', cerrada: ['cerrando', 'cerrada', 'cancelada'].includes(fase) }),
    (e) => {
      if (e instanceof Aviso) return null
      throw e
    })
  const pedidos: Pick<OpcionesVotacion, 'pedirGrupos' | 'pedirRegistro'> = {
    pedirGrupos: (consulta, seudonimos) => gruposDe(o.identidad, consulta, seudonimos),
    pedirRegistro: (consulta) => registroDe(o.identidad, consulta),
  }
  await app.register(async (s) => servicioIdentidad(s, { ...o.identidad, leerConsulta }), { prefix: '/api/identidad' })
  await sumarVotacion(app, { ...o, votacion: { ...o.votacion, ...pedidos } })
  if (o.panel) await app.register(async (s) => panelDemo(s, { ...o.panel!, ...pedidos }), { prefix: '/api/demo' })
  return app
}
