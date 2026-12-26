import helmet from '@fastify/helmet'
import estaticos from '@fastify/static'
import { servicioAdmin, type OpcionesAdmin } from './admin/servicio.ts'
import { Aviso, crearFastify } from './http.ts'
import { servicioIdentidad, type OpcionesIdentidad } from './identidad/servicio.ts'
import { panelDemo, type OpcionesPanel } from './panel-demo.ts'
import { buscarConsulta } from './votacion/consultas.ts'
import { servicioVotacion, type OpcionesVotacion } from './votacion/servicio.ts'

/** Une web y servicios bajo una dirección. Identidad y votación no comparten nada y pueden desplegarse aparte. */
export async function crearApp(o: {
  identidad: Omit<OpcionesIdentidad, 'leerRequisitos'>
  votacion: OpcionesVotacion
  admin: OpcionesAdmin
  web?: string
  panel?: OpcionesPanel
}) {
  const app = crearFastify()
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
    leerRequisitos: (id) => buscarConsulta(o.votacion.bd, id).then(
      ({ consulta }) => consulta.config.requisitos,
      (e) => {
        if (e instanceof Aviso) return null
        throw e
      }),
  }
  await app.register(async (s) => servicioIdentidad(s, identidad), { prefix: '/api/identidad' })
  await app.register(async (s) => servicioVotacion(s, o.votacion), { prefix: '/api/votacion' })
  await app.register(async (s) => servicioAdmin(s, o.admin), { prefix: '/api/admin' })
  if (o.panel) await app.register(async (s) => panelDemo(s, o.panel!), { prefix: '/api/demo' })
  if (o.web) await app.register(estaticos, { root: o.web })
  return app
}
