import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { cifrarVoto, firmarVoto, nuevaClaveDeFirma, type ConfigConsulta, type Consulta, type VotoFirmado } from '@appvotar/cripto'
import { abrirHerramienta } from '@appvotar/custodio'
import { crearApp } from '../src/app.ts'
import { abrirBd } from '../src/bd.ts'
import { configDemo, crearConsultaSimulada, pedirInterno } from '../src/consulta-demo.ts'
import { fabricaDeVotantes } from '../src/identidad/votantes-demo.ts'
import { Simulador } from '../src/identidad/verificador.ts'
import { clavePublicaHex, habilitar } from '../src/permisos.ts'
import { sha } from '../src/votacion/consultas.ts'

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

export async function preparar(maximoPorMinuto = 10_000, cambios: Partial<ConfigConsulta> = {}) {
  const carpeta = mkdtempSync(join(tmpdir(), 'appvotar-'))
  const [bdI, bdV] = await Promise.all([nuevaBd('identidad'), nuevaBd('votacion')])
  const archivoCustodio = (id: string, n: number) => join(carpeta, `${id}-${n}.json`)
  const firma = generateKeyPairSync('ed25519')
  const claveSeudonimos = randomBytes(32)
  const crearVotantes = fabricaDeVotantes(bdI, claveSeudonimos, firma.privateKey)
  const app = await crearApp({
    identidad: {
      bd: bdI, verificador: new Simulador(), claveDni: randomBytes(32), claveSeudonimos,
      claveFirma: firma.privateKey, enviarCodigo: async () => {}, mostrarCodigo: true, cookieSegura: true, maximoPorMinuto,
    },
    votacion: { bd: bdV, clavePermisos: firma.publicKey, maximoPorMinuto: 10_000 },
    admin: { bd: bdV, origen: 'http://localhost:8080', cookieSegura: true, maximoPorMinuto: 10_000 },
    panel: { bd: bdV, archivoCustodio, archivoInvitaciones: () => '', nuevaConsulta: async () => {}, crearVotantes },
  })
  const consulta = await crearConsultaSimulada(bdV, app, { ...configDemo(clavePublicaHex(firma.publicKey)), desagregacion: { dimensiones: [], minimo: 50 }, ...cambios }, archivoCustodio)
  const fichas = [1, 2, 3].map((n) => JSON.parse(readFileSync(archivoCustodio(consulta.config.id, n), 'utf8')).ficha as string)

  /** Lo que hace el dispositivo de la persona, con identidad habilitando su clave. */
  const emitir = async (c: Consulta, seudonimo: string, elecciones: Record<string, string>): Promise<VotoFirmado> => {
    const clave = nuevaClaveDeFirma()
    return firmarVoto(c, await cifrarVoto(c, seudonimo, elecciones), clave, habilitar(firma.privateKey, c.huella, seudonimo, clave.publica))
  }
  /** Los custodios indicados firman, y abren lo que ya tenga las firmas necesarias. */
  const firmarTodo = async (id = consulta.config.id, quienes = [1, 2, 3]) => {
    for (const n of quienes) {
      const h = await abrirHerramienta(archivoCustodio(id, n), pedirInterno(app))
      try {
        for (const b of (await h.pendientes()).firmar) await h.firmar(b)
        const plan = await h.tablas()
        if (plan?.paso === 'firmar') await h.firmarTablas(plan)
      } finally {
        h.cerrar()
      }
    }
  }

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
  /** Sesión de administrador sin passkey. El ingreso real se prueba en el navegador. */
  const comoAdmin = async (nombre: string) => {
    await bdV.consultar('INSERT INTO administradores VALUES ($1, $1, $1, $1, 0)', [nombre])
    await bdV.consultar(`INSERT INTO sesiones_admin VALUES ($1, $2, now() + interval '1 hour')`, [sha(`ficha-${nombre}`), nombre])
    return async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => {
      const r = await app.inject({ method, url: `/api/admin/${url}`, cookies: { admin: `ficha-${nombre}` }, ...(payload && { payload }) })
      return { estado: r.statusCode, datos: r.json() }
    }
  }
  const cerrar = async () => {
    await app.close()
    rmSync(carpeta, { recursive: true, force: true })
    await Promise.all([bdI.cerrar(), bdV.cerrar()])
  }
  return { app, carpeta, emitir, firmarTodo, crearVotantes, claveSeudonimos, pedir: pedirInterno(app), comoAdmin, archivoCustodio, fichas, bdI, bdV, consulta, firma, post, get, alta, permiso, cerrar }
}
