// Demo en un solo comando: identidad simulada, emails en pantalla y datos ficticios.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crearApp } from './app.ts'
import { abrirBd } from './bd.ts'
import { configDemo, crearConsulta } from './consulta-demo.ts'
import { Simulador } from './identidad/verificador.ts'
import { prepararVotacion, publicarConsulta } from './votacion/servicio.ts'

if (process.env.NODE_ENV === 'production') throw new Error('La demo no debe usarse en producción')

const raiz = fileURLToPath(new URL('../../../', import.meta.url))
const datos = process.env.DATOS ?? join(raiz, 'datos')
const web = join(raiz, 'apps/web/dist')
const guardar = (ruta: string, valor: unknown) =>
  writeFileSync(ruta, JSON.stringify(valor, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), { mode: 0o600, flag: 'wx' })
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
const claveFirma = createPrivateKey(secretos.firma)

const [bdIdentidad, bdVotacion] = await Promise.all([
  abrirBd(process.env.BD_IDENTIDAD, join(datos, 'identidad')),
  abrirBd(process.env.BD_VOTACION, join(datos, 'votacion')),
])
await prepararVotacion(bdVotacion)
if (!(await bdVotacion.consultar('SELECT 1 FROM consultas LIMIT 1')).length) {
  const { consulta, secretos: partes } = await crearConsulta(configDemo)
  // Se guardan para la entrega 3. En la vida real cada custodio tiene la suya en su propio equipo.
  partes.forEach((p, i) => guardar(join(datos, 'custodios', `custodio-${i + 1}-${consulta.huella.slice(0, 8)}.json`), p))
  await publicarConsulta(bdVotacion, consulta)
}

const app = await crearApp({
  identidad: {
    bd: bdIdentidad,
    verificador: new Simulador(),
    claveDni: Buffer.from(secretos.dni, 'hex'),
    claveSeudonimos: Buffer.from(secretos.seudonimos, 'hex'),
    claveFirma,
    enviarCodigo: async () => {},
    mostrarCodigo: true,
    cookieSegura: process.env.COOKIE_SEGURA !== 'no',
  },
  votacion: { bd: bdVotacion, clavePermisos: createPublicKey(claveFirma) },
  web,
})
for (const s of ['SIGINT', 'SIGTERM'] as const)
  process.once(s, async () => {
    await app.close()
    await Promise.all([bdIdentidad.cerrar(), bdVotacion.cerrar()])
    process.exit(0)
  })
const puerto = Number(process.env.PUERTO ?? 8080)
await app.listen({ port: puerto, host: process.env.HOST ?? '127.0.0.1' })
console.log(`\n  AppVotar (simulación) en http://localhost:${puerto}\n`)
