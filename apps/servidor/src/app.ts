import helmet from '@fastify/helmet'
import estaticos from '@fastify/static'
import { servicioIdentidad, type OpcionesIdentidad } from './identidad/servicio.ts'
import { servicioVotacion, type OpcionesVotacion } from './votacion/servicio.ts'
import { crearFastify } from './http.ts'
import { panelDemo, type OpcionesPanel } from './panel-demo.ts'

/** Une web y servicios bajo una dirección. Los servicios no comparten nada y pueden desplegarse aparte. */
export async function crearApp(o: { identidad: OpcionesIdentidad; votacion: OpcionesVotacion; web?: string; panel?: OpcionesPanel }) {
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
  await app.register(async (s) => servicioIdentidad(s, o.identidad), { prefix: '/api/identidad' })
  await app.register(async (s) => servicioVotacion(s, o.votacion), { prefix: '/api/votacion' })
  if (o.panel) await app.register(async (s) => panelDemo(s, o.panel!), { prefix: '/api/demo' })
  if (o.web) await app.register(estaticos, { root: o.web })
  return app
}
