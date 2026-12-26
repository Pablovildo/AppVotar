import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import type { Consulta } from '@appvotar/cripto'
import { crearApp } from '../src/app.ts'
import { abrirBd } from '../src/bd.ts'
import { configDemo, crearConsulta } from '../src/consulta-demo.ts'
import { Simulador } from '../src/identidad/verificador.ts'
import { prepararVotacion, publicarConsulta } from '../src/votacion/servicio.ts'

/** Con BD_PRUEBAS (URL de un servidor PostgreSQL) usa bases reales y nuevas; si no, embebidas. */
async function nuevaBd(nombre: string) {
  const url = process.env.BD_PRUEBAS
  if (!url) return abrirBd()
  const base = `prueba_${nombre}_${randomUUID().replaceAll('-', '')}`
  const admin = await abrirBd(url)
  await admin.ejecutar(`CREATE DATABASE ${base}`)
  await admin.cerrar()
  const destino = new URL(url)
  destino.pathname = `/${base}`
  return abrirBd(destino.href)
}

export async function preparar(maximoPorMinuto = 10_000) {
  const carpeta = mkdtempSync(join(tmpdir(), 'appvotar-'))
  const [bdI, bdV, creada] = await Promise.all([nuevaBd('identidad'), nuevaBd('votacion'), crearConsulta(configDemo)])
  const consulta: Consulta = creada.consulta
  await prepararVotacion(bdV)
  await publicarConsulta(bdV, consulta, creada.credenciales.map((c) => c.ficha))
  const archivoCustodio = (_consulta: string, n: number) => join(carpeta, `custodio-${n}.json`)
  for (const c of creada.credenciales) writeFileSync(archivoCustodio('', c.numero), JSON.stringify(c))
  const firma = generateKeyPairSync('ed25519')
  const app = await crearApp({
    identidad: {
      bd: bdI, verificador: new Simulador(), claveDni: randomBytes(32), claveSeudonimos: randomBytes(32),
      claveFirma: firma.privateKey, enviarCodigo: async () => {}, mostrarCodigo: true, cookieSegura: true, maximoPorMinuto,
    },
    votacion: { bd: bdV, clavePermisos: firma.publicKey, maximoPorMinuto },
    panel: { bd: bdV, archivoCustodio, nuevaConsulta: async () => {} },
  })

  const post = async (url: string, payload: object = {}, sesion?: string) => {
    const r = await app.inject({ method: 'POST', url: `/api/${url}`, payload, ...(sesion && { cookies: { sesion } }) })
    return { estado: r.statusCode, datos: r.json(), sesion: r.cookies.find((c) => c.name === 'sesion')?.value ?? '', cookie: r.headers['set-cookie'] }
  }
  const get = async (url: string) => (await app.inject({ url: `/api/${url}` })).json()
  const alta = async (dni: string, email = `${dni}@ejemplo.test`, clave = 'una clave larga') => {
    const v = await post('identidad/verificacion', { dni })
    const c = await post('identidad/cuenta', { ficha: v.datos.ficha, email, clave })
    const fin = await post('identidad/codigo', { ficha: v.datos.ficha, codigo: c.datos.emailSimulado.codigo })
    return { ...fin, verificacion: v.datos }
  }
  const permiso = async (sesion: string) => (await post('identidad/permiso', { consulta: consulta.config.id }, sesion)).datos as { seudonimo: string; permiso: string }
  const cerrar = async () => {
    await app.close()
    rmSync(carpeta, { recursive: true, force: true })
    await Promise.all([bdI.cerrar(), bdV.cerrar()])
  }
  return { app, archivoCustodio, credenciales: creada.credenciales, bdI, bdV, consulta, firma, post, get, alta, permiso, cerrar }
}
