// Ensayo con personas reales y DNI inventados. Sin panel de la demo ni claves de custodios en el servidor.
//   (sin argumentos)   servidor
//   invitar <n>        crea invitaciones y las escribe como CSV
//   estado             cuántas personas llegaron a cada paso
//   admin              enlace para crear un administrador
import { comprobanteDe } from '@appvotar/cripto'
import { createPublicKey } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crearAlta, prepararAdmin } from './admin/servicio.ts'
import { crearApp } from './app.ts'
import { abrirBd } from './bd.ts'
import { crearInvitaciones } from './identidad/invitaciones.ts'
import { Simulador } from './identidad/verificador.ts'
import { clavePublicaHex } from './permisos.ts'
import { leerSecretos } from './secretos.ts'

const falta = (nombre: string): never => {
  throw new Error(`Falta la variable ${nombre}`)
}
const variable = (nombre: string) => process.env[nombre] || falta(nombre)
const origen = new URL(variable('ORIGEN')).origin
if (!origen.startsWith('https://') && new URL(origen).hostname !== 'localhost') throw new Error('ORIGEN tiene que empezar con https://')

const [bdIdentidad, bdVotacion] = await Promise.all([abrirBd(variable('BD_IDENTIDAD')), abrirBd(variable('BD_VOTACION'))])
const cerrarBases = () => Promise.all([bdIdentidad.cerrar(), bdVotacion.cerrar()])
const [orden, valor] = process.argv.slice(2)

if (orden === 'invitar') {
  const fichas = await crearInvitaciones(bdIdentidad, Number(valor))
  console.log(['numero,enlace', ...fichas.map((f, i) => `${i + 1},${origen}/#ensayo=${f}`)].join('\n'))
  await cerrarBases()
} else if (orden === 'estado') {
  const [i] = await bdIdentidad.consultar(
    'SELECT count(*)::int AS creadas, count(*) FILTER (WHERE abierta)::int AS abiertas, (SELECT count(*)::int FROM cuentas) AS cuentas FROM invitaciones')
  console.log(`Invitaciones: ${i!.creadas}. Abiertas: ${i!.abiertas}. Cuentas creadas: ${i!.cuentas}.`)
  for (const c of await bdVotacion.consultar(
    `SELECT config->>'titulo' AS titulo, estado, (SELECT count(*)::int FROM votos v WHERE v.consulta_id = c.id) AS votos FROM consultas c ORDER BY numero`))
    console.log(`${c.titulo} (${c.estado}): ${c.votos} votos.`)
  // Los custodios lo comparan con el que muestra su herramienta al sumarse.
  console.log(`Código del servicio de identidad: ${comprobanteDe(clavePublicaHex(leerSecretos(join(variable('DATOS'), 'secretos.json')).claveFirma))}`)
  await cerrarBases()
} else if (orden === 'admin') {
  await prepararAdmin(bdVotacion)
  console.log(`Enlace de un solo uso, vence en 24 horas:\n${await crearAlta(bdVotacion, origen)}`)
  await cerrarBases()
} else if (orden) {
  throw new Error(`Orden desconocida: ${orden}`)
} else {
  const datos = variable('DATOS')
  mkdirSync(datos, { recursive: true, mode: 0o700 })
  const { claveFirma, ...claves } = leerSecretos(join(datos, 'secretos.json'))
  // Un club o una escuela pueden compartir una sola IP: el límite tiene que dejar pasar a un grupo.
  const maximoPorMinuto = 600
  const app = await crearApp({
    proxies: Number(process.env.PROXIES ?? 0),
    ocultarDeBuscadores: true,
    identidad: {
      bd: bdIdentidad, verificador: new Simulador(), ...claves, claveFirma,
      enviarCodigo: async () => {}, mostrarCodigo: true, cookieSegura: true, soloInvitados: true, maximoPorMinuto,
    },
    votacion: { bd: bdVotacion, clavePermisos: createPublicKey(claveFirma), maximoPorMinuto },
    admin: { bd: bdVotacion, origen, cookieSegura: true },
    web: fileURLToPath(new URL('../../web/dist-ensayo', import.meta.url)),
  })
  for (const s of ['SIGINT', 'SIGTERM'] as const)
    process.once(s, async () => {
      await app.close()
      await cerrarBases()
      process.exit(0)
    })
  await app.listen({ port: Number(process.env.PUERTO ?? 8080), host: process.env.HOST ?? '127.0.0.1' })
  console.log(`AppVotar (ensayo) en ${origen}`)
}
