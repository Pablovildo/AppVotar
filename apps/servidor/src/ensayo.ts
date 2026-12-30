// Ensayo con personas reales y DNI inventados. Sin panel de la demo ni claves de custodios en el servidor.
// Son dos servicios, en servidores y manos distintas. ROL elige cuál es este. La página la publica un tercero: ver despliegue/pagina.yaml.
//   (sin argumentos)   servidor
//   estado             cuántas personas llegaron a cada paso, y los códigos de los servicios
//   mezclar            antes de una copia: borra el orden de llegada. Lo usa despliegue/copiar.sh
//   invitar <n>        identidad: crea invitaciones y las escribe como CSV
//   admin              votacion: enlace para crear un administrador
import { comprobanteDe } from '@appvotar/cripto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { crearAlta, prepararAdmin } from './admin/servicio.ts'
import { crearAppIdentidad, crearAppVotacion } from './app.ts'
import { abrirBd } from './bd.ts'
import { claveDelOtro, clienteDeIdentidad, lectorDeConsultas, leerPedido } from './entre-servicios.ts'
import { crearInvitaciones } from './identidad/invitaciones.ts'
import { mezclarHabilitados } from './identidad/servicio.ts'
import { Simulador } from './identidad/verificador.ts'
import { clavePublicaHex } from './permisos.ts'
import { leerClaveDeVotacion, leerSecretos } from './secretos.ts'
import { prepararVotacion } from './votacion/consultas.ts'
import { mezclarAbiertas, plazosVencidos } from './votacion/escrutinio.ts'

const falta = (nombre: string): never => {
  throw new Error(`Falta la variable ${nombre}`)
}
const variable = (nombre: string) => process.env[nombre] || falta(nombre)
const direccion = (nombre: string) => {
  const { origin, hostname } = new URL(variable(nombre))
  if (!origin.startsWith('https://') && hostname !== 'localhost') throw new Error(`${nombre} tiene que empezar con https://`)
  return origin
}
const ROL = variable('ROL')
if (ROL !== 'identidad' && ROL !== 'votacion') throw new Error('ROL tiene que ser identidad o votacion')
const origenIdentidad = direccion('ORIGEN_IDENTIDAD'), origenVotacion = direccion('ORIGEN_VOTACION'), origenWeb = direccion('ORIGEN_PAGINA')
if (new Set([origenIdentidad, origenVotacion, origenWeb]).size < 3) throw new Error('Identidad, votación y página tienen que estar en direcciones distintas')

const datos = variable('DATOS')
mkdirSync(datos, { recursive: true, mode: 0o700 })
const archivoSecretos = join(datos, 'secretos.json')
const bd = await abrirBd(variable('BD'))
const [orden, valor] = process.argv.slice(2)
// Un club o una escuela pueden compartir una sola IP: el límite tiene que dejar pasar a un grupo.
const maximoPorMinuto = 600
const comunes = { proxies: Number(process.env.PROXIES ?? 0), ocultarDeBuscadores: true }
type App = Awaited<ReturnType<typeof crearAppIdentidad>>
type Servicio = { ordenes: Record<string, () => Promise<void>>; iniciar(): Promise<App> }

/** Quien opera cada servicio lo compara por teléfono con quien opera el otro. Los custodios comparan el de identidad. */
const codigos = (propia: string, otra: string | null) => {
  const [aca, alla] = ROL === 'identidad' ? ['identidad', 'votación'] : ['votación', 'identidad']
  console.log(`Código del servicio de ${aca}: ${comprobanteDe(propia)}`)
  console.log(`Código del servicio de ${alla}, visto desde acá: ${otra ? comprobanteDe(otra) : 'todavía no se conectaron'}`)
}
const reintentar = async <T>(que: string, f: () => Promise<T>): Promise<T> => {
  for (let n = 0; ; n++)
    try {
      return await f()
    } catch (e: any) {
      if (n % 12 === 0) console.log(`Esperando a ${que}… (${e?.cause?.code ?? e?.message})`)
      await new Promise((sigue) => setTimeout(sigue, 5000))
    }
}

function identidad(): Servicio {
  const { claveFirma, ...claves } = leerSecretos(archivoSecretos)
  const publica = clavePublicaHex(claveFirma)
  const votacion = claveDelOtro(join(datos, 'votacion.json'), 'votacion', origenVotacion)
  return {
    ordenes: {
      mezclar: () => mezclarHabilitados(bd, true),
      async invitar() {
        const fichas = await crearInvitaciones(bd, Number(valor))
        console.log(['numero,enlace', ...fichas.map((f, i) => `${i + 1},${origenWeb}/#ensayo=${f}`)].join('\n'))
      },
      async estado() {
        const [i] = await bd.consultar(
          'SELECT count(*)::int AS creadas, count(*) FILTER (WHERE abierta)::int AS abiertas, (SELECT count(*)::int FROM cuentas) AS cuentas FROM invitaciones')
        console.log(`Invitaciones: ${i!.creadas}. Abiertas: ${i!.abiertas}. Cuentas creadas: ${i!.cuentas}.`)
        for (const c of await bd.consultar(
          `SELECT consulta->'config'->>'titulo' AS titulo, (SELECT count(*)::int FROM habilitados h WHERE h.consulta_id = c.id) AS n FROM consultas_vistas c ORDER BY 1`))
          console.log(`${c.titulo}: ${c.n} personas habilitadas.`)
        codigos(publica, votacion.guardada())
      },
    },
    async iniciar() {
      const app = await crearAppIdentidad({
        ...comunes, origenWeb,
        identidad: {
          bd, verificador: new Simulador(), ...claves, claveFirma,
          enviarCodigo: async () => {}, mostrarCodigo: true, cookieSegura: true, soloInvitados: true, maximoPorMinuto,
          leerConsulta: lectorDeConsultas(bd, origenVotacion, publica),
          leerPedido: async (permiso) => leerPedido(await votacion.pedir(), permiso),
        },
      })
      // No frena el inicio: los dos servicios se esperarían mutuamente.
      void reintentar('votación', votacion.pedir)
      return app
    },
  }
}

function votacion(): Servicio {
  const clave = leerClaveDeVotacion(archivoSecretos)
  const identidad = claveDelOtro(join(datos, 'identidad.json'), 'identidad', origenIdentidad)
  return {
    ordenes: {
      async mezclar() {
        await prepararVotacion(bd)
        await mezclarAbiertas(bd)
      },
      async admin() {
        await prepararAdmin(bd)
        console.log(`Enlace de un solo uso, vence en 24 horas:\n${await crearAlta(bd, origenWeb)}`)
      },
      async estado() {
        await prepararVotacion(bd)
        for (const c of await bd.consultar(
          `SELECT config->>'titulo' AS titulo, estado, votos_borrados, (SELECT count(*)::int FROM votos v WHERE v.consulta_id = c.id) AS votos FROM consultas c ORDER BY numero`))
          console.log(`${c.titulo} (${c.estado}): ${c.votos} votos${c.votos_borrados ? '. Los votos cifrados ya se borraron' : ''}.`)
        for (const c of await plazosVencidos(bd))
          if (c.faltan) console.log(`Atención: ${c.titulo} pasó los 30 días y sus votos no se borran, porque falta abrir ${c.faltan} bloques. Avisá a los custodios.`)
        codigos(clavePublicaHex(clave), identidad.guardada())
      },
    },
    async iniciar() {
      return crearAppVotacion({
        ...comunes, origenWeb,
        votacion: {
          bd, maximoPorMinuto, clavePropia: clavePublicaHex(clave), ...clienteDeIdentidad(origenIdentidad, clave),
          clavePermisos: await reintentar('identidad', identidad.pedir),
        },
        admin: { bd, origen: origenWeb, origenServicio: origenVotacion, cookieSegura: true },
      })
    },
  }
}

const servicio = ROL === 'identidad' ? identidad() : votacion()
if (orden) {
  const f = servicio.ordenes[orden]
  if (!f) throw new Error(`El servicio de ${ROL} no tiene la orden "${orden}". Tiene: ${Object.keys(servicio.ordenes).join(', ')}`)
  await f()
  await bd.cerrar()
} else {
  // Antes de iniciar: mientras espera al otro servicio, también tiene que poder detenerse.
  let app: App | undefined
  for (const s of ['SIGINT', 'SIGTERM'] as const)
    process.once(s, async () => {
      await app?.close()
      await bd.cerrar()
      process.exit(0)
    })
  app = await servicio.iniciar()
  await app.listen({ port: Number(process.env.PUERTO ?? 8080), host: process.env.HOST ?? '127.0.0.1' })
  console.log(`AppVotar (ensayo, ${ROL}) en ${ROL === 'identidad' ? origenIdentidad : origenVotacion}`)
}
