// Demo en un solo comando: identidad simulada, emails en pantalla y datos ficticios.
// Con BD y CLAVE_MAESTRA es la demo pública: un solo servidor, sin archivos propios, y el panel solo para quien administra. Ver docs/demo-publica.md.
import { createPublicKey } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crearApp } from './app.ts'
import { archivosEnBase } from './archivos-demo.ts'
import { abrirBd } from './bd.ts'
import { crearAlta, prepararAdmin } from './admin/servicio.ts'
import { configDemo, crearConsultaSimulada } from './consulta-demo.ts'
import { fabricaDeVotantes } from './identidad/votantes-demo.ts'
import { Simulador } from './identidad/verificador.ts'
import { clavePublicaHex } from './permisos.ts'
import { derivarSecretos, leerSecretos } from './secretos.ts'

if (process.env.NODE_ENV === 'production') throw new Error('La demo no debe usarse en producción')

const raiz = fileURLToPath(new URL('../../../', import.meta.url))
const datos = process.env.DATOS ?? join(raiz, 'datos/entrega-6')
const web = join(raiz, 'apps/web/dist')
const guardar = (ruta: string, valor: unknown) => writeFileSync(ruta, JSON.stringify(valor), { mode: 0o600, flag: 'wx' })
mkdirSync(join(datos, 'custodios'), { recursive: true, mode: 0o700 })

const { BD, CLAVE_MAESTRA } = process.env
const publica = Boolean(BD || CLAVE_MAESTRA)
if (publica && !(BD && CLAVE_MAESTRA)) throw new Error('La demo pública necesita las dos variables: BD y CLAVE_MAESTRA')
if (BD && new URL(BD).hostname.includes('-pooler')) throw new Error('BD tiene que ser la dirección directa de la base, sin "-pooler"')

const { claveDni, claveSeudonimos, claveFirma } = CLAVE_MAESTRA ? derivarSecretos(CLAVE_MAESTRA) : leerSecretos(join(datos, 'secretos.json'))

const [bdIdentidad, bdVotacion] = await Promise.all([
  BD ? abrirBd(BD, undefined, 'identidad') : abrirBd(process.env.BD_IDENTIDAD, join(datos, 'identidad')),
  BD ? abrirBd(BD, undefined, 'votacion') : abrirBd(process.env.BD_VOTACION, join(datos, 'votacion')),
])
await prepararAdmin(bdVotacion)
const guardarArchivos = publica ? await archivosEnBase(bdVotacion, join(datos, 'custodios')) : undefined

const puerto = Number(process.env.PUERTO ?? process.env.PORT ?? 8080)
const local = `http://localhost:${puerto}`
const { CODESPACE_NAME, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN, ORIGEN, RENDER_EXTERNAL_URL } = process.env
const origen = ORIGEN ?? RENDER_EXTERNAL_URL ?? (CODESPACE_NAME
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
  const config = configDemo(clavePublicaHex(claveFirma), n + 1)
  apartar(config.id)
  await crearConsultaSimulada(bdVotacion, app, config, archivoCustodio, local)
}

const app = await crearApp({
  proxies: Number(process.env.PROXIES ?? 0),
  ocultarDeBuscadores: publica,
  identidad: {
    bd: bdIdentidad,
    verificador: new Simulador(),
    claveDni,
    claveSeudonimos,
    claveFirma,
    enviarCodigo: async () => {},
    mostrarCodigo: true,
    ...(publica && { maximoPorMinuto: 600 }), // Un grupo que prueba junto puede compartir la IP.
    cookieSegura: process.env.COOKIE_SEGURA !== 'no',
  },
  votacion: { bd: bdVotacion, clavePermisos: createPublicKey(claveFirma), maximoPorMinuto: 600 },
  admin: {
    bd: bdVotacion, origen, cookieSegura: process.env.COOKIE_SEGURA !== 'no',
    alInvitar(consulta, invitaciones) {
      apartar(consulta)
      guardar(archivoInvitaciones(consulta), invitaciones)
      void guardarArchivos?.().catch((e) => console.error('No se pudieron guardar las invitaciones', e?.code ?? e?.name))
    },
  },
  panel: {
    soloAdministradores: publica, ...(guardarArchivos && { alTerminar: guardarArchivos }),
    bd: bdVotacion, archivoCustodio, archivoInvitaciones, nuevaConsulta, servidor: local, crearVotantes: fabricaDeVotantes(bdIdentidad, claveSeudonimos, claveFirma),
  },
  web,
})
for (const s of ['SIGINT', 'SIGTERM'] as const)
  process.once(s, async () => {
    await app.close()
    await Promise.all([bdIdentidad.cerrar(), bdVotacion.cerrar()])
    process.exit(0)
  })
if (!(await bdVotacion.consultar('SELECT 1 FROM consultas LIMIT 1')).length) {
  await nuevaConsulta()
  await guardarArchivos?.()
}
await app.listen({ port: puerto, host: process.env.HOST ?? '127.0.0.1' })
console.log(`\n  AppVotar (simulación) en ${origen}`)
if (!(await bdVotacion.consultar('SELECT 1 FROM administradores LIMIT 1')).length)
  console.log(`\n  Para crear el primer administrador, abrí este enlace (vence en 24 horas):\n  ${await crearAlta(bdVotacion, origen)}`)
console.log()
