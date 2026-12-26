// Demo en un solo comando: identidad simulada, emails en pantalla y datos ficticios.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crearApp } from './app.ts'
import { abrirBd } from './bd.ts'
import { crearAlta, prepararAdmin } from './admin/servicio.ts'
import { configDemo, crearConsultaSimulada } from './consulta-demo.ts'
import { fabricaDeVotantes } from './identidad/votantes-demo.ts'
import { Simulador } from './identidad/verificador.ts'

if (process.env.NODE_ENV === 'production') throw new Error('La demo no debe usarse en producción')

const raiz = fileURLToPath(new URL('../../../', import.meta.url))
const datos = process.env.DATOS ?? join(raiz, 'datos/entrega-5')
const web = join(raiz, 'apps/web/dist')
const guardar = (ruta: string, valor: unknown) => writeFileSync(ruta, JSON.stringify(valor), { mode: 0o600, flag: 'wx' })
mkdirSync(join(datos, 'custodios'), { recursive: true, mode: 0o700 })

// En producción estas claves van en un gestor de secretos, separadas de las bases.
const archivo = join(datos, 'secretos.json')
if (!existsSync(archivo))
  guardar(archivo, {
    dni: randomBytes(32).toString('hex'),
    seudonimos: randomBytes(32).toString('hex'),
    firma: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
  })
const secretos = JSON.parse(readFileSync(archivo, 'utf8'))
const claveSeudonimos = Buffer.from(secretos.seudonimos, 'hex')
const claveFirma = createPrivateKey(secretos.firma)

const [bdIdentidad, bdVotacion] = await Promise.all([
  abrirBd(process.env.BD_IDENTIDAD, join(datos, 'identidad')),
  abrirBd(process.env.BD_VOTACION, join(datos, 'votacion')),
])
await prepararAdmin(bdVotacion)

const puerto = Number(process.env.PUERTO ?? 8080)
const local = `http://localhost:${puerto}`
const { CODESPACE_NAME, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN, ORIGEN } = process.env
const origen = ORIGEN ?? (CODESPACE_NAME
  ? `https://${CODESPACE_NAME}-${puerto}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN ?? 'app.github.dev'}`
  : local)

const carpeta = (consulta: string) => {
  const ruta = join(datos, 'custodios', consulta)
  mkdirSync(ruta, { recursive: true, mode: 0o700 })
  return ruta
}
const archivoCustodio = (consulta: string, n: number) => join(carpeta(consulta), `custodio-${n}.json`)
const archivoInvitaciones = (consulta: string) => join(carpeta(consulta), 'invitaciones.json')
/** Aparta las claves de un intento anterior de la misma consulta. No se borran. */
const apartar = (consulta: string) => {
  const ruta = join(datos, 'custodios', consulta)
  if (existsSync(ruta)) renameSync(ruta, `${ruta}.${Date.now()}.anterior`)
}
async function nuevaConsulta() {
  const [{ n }] = await bdVotacion.consultar(`SELECT count(*)::int AS n FROM consultas WHERE id LIKE 'terreno-estacion%'`) as [{ n: number }]
  const config = configDemo(n + 1)
  apartar(config.id)
  await crearConsultaSimulada(bdVotacion, app, config, archivoCustodio, local)
}

const app = await crearApp({
  identidad: {
    bd: bdIdentidad,
    verificador: new Simulador(),
    claveDni: Buffer.from(secretos.dni, 'hex'),
    claveSeudonimos,
    claveFirma,
    enviarCodigo: async () => {},
    mostrarCodigo: true,
    cookieSegura: process.env.COOKIE_SEGURA !== 'no',
  },
  votacion: { bd: bdVotacion, clavePermisos: createPublicKey(claveFirma), maximoPorMinuto: 600 },
  admin: {
    bd: bdVotacion, origen, cookieSegura: process.env.COOKIE_SEGURA !== 'no',
    alInvitar(consulta, invitaciones) {
      apartar(consulta)
      guardar(archivoInvitaciones(consulta), invitaciones)
    },
  },
  panel: { bd: bdVotacion, archivoCustodio, archivoInvitaciones, nuevaConsulta, servidor: local, crearVotantes: fabricaDeVotantes(bdIdentidad, claveSeudonimos) },
  web,
})
for (const s of ['SIGINT', 'SIGTERM'] as const)
  process.once(s, async () => {
    await app.close()
    await Promise.all([bdIdentidad.cerrar(), bdVotacion.cerrar()])
    process.exit(0)
  })
if (!(await bdVotacion.consultar('SELECT 1 FROM consultas LIMIT 1')).length) await nuevaConsulta()
await app.listen({ port: puerto, host: process.env.HOST ?? '127.0.0.1' })
console.log(`\n  AppVotar (simulación) en ${origen}`)
if (!(await bdVotacion.consultar('SELECT 1 FROM administradores LIMIT 1')).length)
  console.log(`\n  Para crear el primer administrador, abrí este enlace (vence en 24 horas):\n  ${await crearAlta(bdVotacion, origen)}`)
console.log()
