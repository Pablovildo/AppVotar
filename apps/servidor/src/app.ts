import helmet from '@fastify/helmet'
import estaticos from '@fastify/static'
import { servicioAdmin, type OpcionesAdmin } from './admin/servicio.ts'
import { Aviso, crearFastify } from './http.ts'
import { gruposDe, servicioIdentidad, type OpcionesIdentidad } from './identidad/servicio.ts'
import { panelDemo, type OpcionesPanel } from './panel-demo.ts'
import { clavePublicaHex } from './permisos.ts'
import { buscarConsulta } from './votacion/consultas.ts'
import type { PedirGrupos } from './votacion/tablas.ts'
import { servicioVotacion, type OpcionesVotacion } from './votacion/servicio.ts'

/** Une web y servicios bajo una dirección. Identidad y votación no comparten nada y pueden desplegarse aparte. */
export async function crearApp(o: {
  identidad: Omit<OpcionesIdentidad, 'leerConsulta'>
  votacion: Omit<OpcionesVotacion, 'pedirGrupos'>
  admin: Omit<OpcionesAdmin, 'habilita'>
  web?: string
  proxies?: number
  ocultarDeBuscadores?: boolean
  panel?: Omit<OpcionesPanel, 'pedirGrupos'>
}) {
  const app = crearFastify(o.proxies)
  if (o.ocultarDeBuscadores) app.addHook('onSend', async (_pedido, respuesta) => void respuesta.header('x-robots-tag', 'noindex'))
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], baseUri: ["'none'"], formAction: ["'none'"],
        frameAncestors: ["'none'"], objectSrc: ["'none'"], imgSrc: ["'self'", 'data:'],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
  })
  const identidad: OpcionesIdentidad = {
    ...o.identidad,
    // Es un dato público. Con los servicios desplegados aparte, se pide a /api/votacion/consultas/:id.
    leerConsulta: (id) => buscarConsulta(o.votacion.bd, id).then(
      ({ consulta }) => ({ huella: consulta.huella, requisitos: consulta.config.requisitos }),
      (e) => {
        if (e instanceof Aviso) return null
        throw e
      }),
  }
  // Con los servicios desplegados aparte, es un pedido firmado de votación a identidad.
  const pedirGrupos: PedirGrupos = (consulta, seudonimos) => gruposDe(o.identidad, consulta, seudonimos)
  await app.register(async (s) => servicioIdentidad(s, identidad), { prefix: '/api/identidad' })
  await app.register(async (s) => servicioVotacion(s, { ...o.votacion, pedirGrupos }), { prefix: '/api/votacion' })
  await app.register(async (s) => servicioAdmin(s, { ...o.admin, habilita: clavePublicaHex(o.votacion.clavePermisos) }), { prefix: '/api/admin' })
  if (o.panel) await app.register(async (s) => panelDemo(s, { ...o.panel!, pedirGrupos }), { prefix: '/api/demo' })
  if (o.web) await app.register(estaticos, {
    root: o.web,
    preCompressed: true,
    // Los nombres de assets/ incluyen su contenido: nunca cambian. La página siempre se consulta, para recibir las versiones nuevas.
    setHeaders: (respuesta, ruta) =>
      void respuesta.header('cache-control', /[\\/]assets[\\/]/.test(ruta) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    cacheControl: false,
  })
  return app
}
