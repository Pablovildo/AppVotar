// Corre en el equipo del custodio. Desconfía del servidor: usa su propia copia de la consulta.
import '@appvotar/cripto/rapido'
import {
  exigirRegistrados, PLAN, verificarRegistro,
  combinarPartes, congelarConsulta, Custodio, generarAporte, huella, validarConfig,
  type AporteClave, type Aval, type ConfigConsulta, type Consulta, type Memoria, type Registro, type Tabla, type VotoFirmado,
} from '@appvotar/cripto'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { abrirSobre, cerrarSobre, codigoCorto, nuevoTransporte, resumen, type Participante, type Sobre } from './ceremonia.ts'

type Parte = { readonly de: number; readonly para: number; readonly valor: string }
type Datos = {
  servidor: string
  ficha: string
  numero: number
  config: ConfigConsulta
  aporte: AporteClave
  transporte: { publica: string; privada: string }
  /** Con ella firma qué conjuntos de votos aceptó. */
  claveFirma: string
  /** Mientras dura la ceremonia, las que generó este custodio. Después, solo las que recibió. */
  partes: Parte[]
  /** Se borra cuando el servidor confirma la inscripción. */
  invitacion?: string
  /** Resumen que el custodio comparó con los demás. */
  comparado?: string
  /** Solo cuando la ceremonia terminó. */
  consulta?: Consulta
  /** Cuántas aperturas hay anotadas al lado, y su huella. Delata si ese archivo falta o es viejo. */
  anotadas?: Sello
}
type Sello = { lineas: number; huella: string }
type EstadoCeremonia = {
  participantes: { numero: number; nombre: string; aporte: AporteClave | null; transporte: string | null; envio: boolean; confirmo: boolean }[]
  sobres: { de: number; sobre: Sobre }[]
}

export type BloquePendiente = { numero: number; cantidad: number }
/** Lo que este custodio puede hacer ahora. `faltan`: quiénes todavía no firmaron lo que este custodio ya firmó. */
export type Pendientes = { firmar: BloquePendiente[]; abrir: BloquePendiente[]; faltan: string[] }
/** Tablas por grupo, después del cierre. `bloques` son los números de todos los bloques. */
export type PlanPendiente = { bloques: number[]; tablas: Tabla[]; paso: 'firmar' | 'abrir' | 'esperar'; faltan: string[] }
/** Hace un pedido al servicio de votación, con la credencial indicada. */
export type Pedir = (ruta: string, ficha: string, cuerpo?: object) => Promise<any>
export type PasoCeremonia =
  | { paso: 'faltan-aportes' | 'faltan-partes' | 'faltan-confirmaciones'; faltan: string[] }
  | { paso: 'lista'; huella: string }

/** Cada línea es una apertura: ["id de apertura", ["voto", …]]. Solo se agrega, nunca se reescribe. */
function memoriaEnArchivo(ruta: string, sello: { leer(): Sello | undefined; guardar(s: Sello): void }): Memoria {
  const lineas = () => (existsSync(ruta) ? readFileSync(ruta, 'utf8').split('\n').filter(Boolean) : [])
  return {
    async leer() {
      const todas = lineas()
      const s = sello.leer()
      // Puede haber una de más, si el equipo se apagó antes de sellarla. Nunca de menos.
      if (s && (todas.length < s.lineas || huella(todas.slice(0, s.lineas)) !== s.huella))
        throw new Error(`Falta el archivo ${ruta} o no es el último. Sin él no se puede saber qué votos ya abriste. Buscá la copia más reciente de los dos archivos y no sigas sin ella`)
      // Un archivo dañado detiene todo a propósito: seguir sin memoria sería inseguro.
      return todas.flatMap((linea) => {
        const [apertura, votos] = JSON.parse(linea) as [string, string[]]
        return votos.map((v) => [v, apertura] as const)
      })
    },
    async anotar(votos, apertura) {
      const archivo = await open(ruta, 'a', 0o600)
      try {
        await archivo.writeFile(JSON.stringify([apertura, votos]) + '\n')
        await archivo.sync()
      } finally {
        await archivo.close()
      }
      const todas = lineas()
      sello.guardar({ lineas: todas.length, huella: huella(todas) })
    },
  }
}

/** Reemplaza el archivo de una vez: un corte de luz no puede dejarlo por la mitad. */
function guardar(ruta: string, datos: Datos): void {
  const f = openSync(`${ruta}.nuevo`, 'w', 0o600)
  try {
    writeFileSync(f, JSON.stringify(datos))
    fsyncSync(f)
  } finally {
    closeSync(f)
  }
  renameSync(`${ruta}.nuevo`, ruta)
}
const cargar = (ruta: string) => JSON.parse(readFileSync(ruta, 'utf8')) as Datos

/** Evita dos herramientas a la vez con la misma credencial: no verían lo que abre la otra. */
function tomarTurno(ruta: string): () => void {
  for (let intento = 0; intento < 2; intento++) {
    try {
      const f = openSync(ruta, 'wx', 0o600)
      writeFileSync(f, String(process.pid))
      closeSync(f)
      return () => rmSync(ruta, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const otro = Number(readFileSync(ruta, 'utf8'))
      if (!otro || otro === process.pid || estaVivo(otro)) break
      rmSync(ruta, { force: true }) // Quedó de una ejecución interrumpida.
    }
  }
  throw new Error('Esta credencial ya se está usando en otra ventana')
}
const estaVivo = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Separa el enlace que recibe el custodio: https://pagina/#custodio=INVITACION&servidor=https://votos. Sin servidor, es el de la página. */
export function leerEnlace(enlace: string): { servidor: string; invitacion: string } | null {
  if (!URL.canParse(enlace)) return null
  const url = new URL(enlace)
  const [, invitacion, servidor] = /^#custodio=([\w-]{20,100})(?:&servidor=(https:\/\/[\w.-]+(?::\d+)?))?$/.exec(url.hash) ?? []
  return invitacion ? { servidor: servidor ?? url.origin, invitacion } : null
}

/** Primer paso: genera la clave en este equipo y publica solo la mitad pública. */
export async function sumarse(o: {
  archivo: string
  servidor: string
  invitacion: string
  pedir: Pedir
  aceptar(config: ConfigConsulta, nombre: string): Promise<boolean>
}): Promise<boolean> {
  let d: Datos
  if (existsSync(o.archivo)) {
    d = cargar(o.archivo)
    if (d.invitacion !== o.invitacion) throw new Error('Ese archivo ya existe y es de otra invitación. Elegí otro nombre')
  } else {
    const { numero, config } = (await o.pedir('custodio/invitacion', '', { invitacion: o.invitacion })) as { numero: number; config: ConfigConsulta }
    validarConfig(config)
    if (!config.nombresCustodios[numero - 1]) throw new Error('La invitación no corresponde a ningún custodio')
    if (!(await o.aceptar(config, config.nombresCustodios[numero - 1]!))) return false
    const { aporte, partes, claveFirma } = await generarAporte(config.id, numero, config.custodios, config.umbral)
    d = {
      servidor: o.servidor, ficha: randomBytes(32).toString('base64url'), numero, config, aporte, claveFirma,
      transporte: await nuevoTransporte(), partes: partes.map((p) => ({ ...p, valor: p.valor.toString() })), invitacion: o.invitacion,
    }
    // Se guarda antes de inscribirse: si se corta la conexión, se puede repetir con la misma clave.
    guardar(o.archivo, d)
  }
  await o.pedir('custodio/inscripcion', '', { invitacion: o.invitacion, ficha: d.ficha, aporte: d.aporte, transporte: d.transporte.publica })
  delete d.invitacion
  guardar(o.archivo, d)
  return true
}

export async function abrirHerramienta(archivo: string, pedirPropio?: Pedir) {
  if (!existsSync(archivo)) throw new Error('No existe ese archivo de credencial')
  const cerrar = tomarTurno(`${archivo}.turno`)
  try {
    const d = cargar(archivo)
    const pedir = pedirPropio ?? porHttp(d.servidor)
    if (d.invitacion) throw new Error('Falta terminar la inscripción. Repetí el comando con el enlace de invitación')
    let custodio: Promise<Custodio> | undefined
    const memoria = memoriaEnArchivo(`${archivo}.abiertos`, {
      leer: () => d.anotadas,
      guardar: (s) => {
        d.anotadas = s
        guardar(archivo, d)
      },
    })
    const conClave = () => {
      if (!d.consulta) throw new Error('La clave todavía no está lista')
      return (custodio ??= Custodio.crear(
        d.numero, d.consulta, d.partes.map((p) => ({ ...p, valor: BigInt(p.valor) })), d.claveFirma, memoria))
    }

    const sinFirmar = (avales: Aval[]) => d.config.nombresCustodios.filter((_, i) => !avales.some((a) => a.custodio === i + 1))
    const listo = (avales: Aval[]) => avales.length >= d.config.avales
    const firmado = (avales: Aval[]) => avales.some((a) => a.custodio === d.numero)
    const estadoDeBloques = async () => (await pedir('custodio/bloques', d.ficha)) as (BloquePendiente & { entregado: boolean; abierto: boolean; avales: Aval[] })[]
    const bajar = async (b: BloquePendiente): Promise<VotoFirmado[]> => {
      const { votos } = (await pedir(`custodio/bloques/${b.numero}`, d.ficha)) as { votos: VotoFirmado[] }
      if (votos.length !== b.cantidad) throw new Error('El servidor entregó una cantidad de votos distinta a la anunciada')
      return votos
    }
    const bajarTodos = async (numeros: number[]) => {
      const bloques: VotoFirmado[][] = []
      for (const n of numeros) bloques.push((await pedir(`custodio/bloques/${n}`, d.ficha)).votos)
      return bloques
    }

    return {
      numero: d.numero,
      nombre: d.config.nombresCustodios[d.numero - 1]!,
      titulo: d.config.titulo,
      cierra: new Date(d.config.cierra),
      get claveLista() {
        return d.consulta !== undefined
      },

      /** Avanza todo lo posible. `comparar` pregunta si los demás custodios ven el mismo código. */
      async ceremonia(comparar: (codigo: string) => Promise<boolean>): Promise<PasoCeremonia> {
        const leer = () => pedir('custodio/ceremonia', d.ficha) as Promise<EstadoCeremonia>
        let e = await leer()
        const faltan = (f: (p: EstadoCeremonia['participantes'][number]) => unknown) => e.participantes.filter((p) => !f(p)).map((p) => p.nombre)
        const yo = () => e.participantes.find((p) => p.numero === d.numero)!

        if (!d.consulta) {
          if (faltan((p) => p.aporte && p.transporte).length) return { paso: 'faltan-aportes', faltan: faltan((p) => p.aporte && p.transporte) }
          const participantes: Participante[] = e.participantes.map((p) => ({ numero: p.numero, aporte: p.aporte!, transporte: p.transporte! }))
          const propio = participantes[d.numero - 1]
          if (huella(propio) !== huella({ numero: d.numero, aporte: d.aporte, transporte: d.transporte.publica }))
            throw new Error('El servidor muestra una clave que no es la tuya. No sigas y avisá a los demás custodios')
          const consulta = await congelarConsulta(d.config, participantes.map((p) => p.aporte)) // Verifica todos los aportes.
          const r = resumen(d.config, participantes)
          if (d.comparado && d.comparado !== r) throw new Error('Los datos cambiaron después de comparar el código. No sigas y avisá a los demás custodios')
          if (!d.comparado) {
            if (!(await comparar(codigoCorto(r)))) throw new Error('Los códigos no coinciden. No sigas y avisá a los demás custodios')
            d.comparado = r
            guardar(archivo, d)
          }
          if (!yo().envio) {
            const sobres = await Promise.all(participantes.filter((p) => p.numero !== d.numero).map(async (p) => ({
              para: p.numero,
              sobre: await cerrarSobre(p.transporte, r, d.numero, p.numero, d.partes.find((x) => x.para === p.numero)!.valor),
            })))
            await pedir('custodio/sobres', d.ficha, { sobres })
            e = await leer()
          }
          if (faltan((p) => p.envio).length) return { paso: 'faltan-partes', faltan: faltan((p) => p.envio) }
          const recibidas: Parte[] = [d.partes.find((p) => p.para === d.numero)!]
          for (const { de, sobre } of e.sobres)
            recibidas.push({ de, para: d.numero, valor: await abrirSobre(d.transporte.privada, r, de, d.numero, sobre) })
          // Comprueba cada parte contra lo que su autor publicó.
          combinarPartes(d.numero, consulta.aportes, recibidas.map((p) => ({ ...p, valor: BigInt(p.valor) })))
          d.consulta = consulta
          d.partes = recibidas // Las que eran para otros ya no hacen falta y se borran.
          guardar(archivo, d)
        }
        if (!yo().confirmo) {
          await pedir('custodio/confirmacion', d.ficha, { huella: d.consulta.huella })
          e = await leer()
        }
        const sin = faltan((p) => p.confirmo)
        return sin.length ? { paso: 'faltan-confirmaciones', faltan: sin } : { paso: 'lista', huella: d.consulta.huella }
      },

      async pendientes(): Promise<Pendientes> {
        const bloques = (await estadoDeBloques()).filter((b) => !b.entregado && !b.abierto)
        const elegir = (f: (b: (typeof bloques)[number]) => boolean) => bloques.filter(f).map(({ numero, cantidad }) => ({ numero, cantidad }))
        const esperan = bloques.filter((b) => firmado(b.avales) && !listo(b.avales))
        return {
          firmar: elegir((b) => !firmado(b.avales)),
          abrir: elegir((b) => firmado(b.avales) && listo(b.avales)),
          faltan: d.config.nombresCustodios.filter((n) => esperan.some((b) => sinFirmar(b.avales).includes(n))),
        }
      },
      /**
       * Controla el registro de identidad contra todos los votos que este custodio firmó. `null`: todavía no se publicó.
       * `votos` son los que firmó este custodio; `personas`, las que identidad dice haber habilitado.
       */
      async registro(): Promise<{ personas: number; votos: number } | null> {
        if (!d.consulta) return null
        const { registro } = (await pedir('custodio/registro', d.ficha)) as { registro: Registro | null }
        if (!registro) return null
        verificarRegistro(d.consulta, registro)
        const votos = [...new Set((await memoria.leer()).map(([v]) => v))].filter((v) => v !== PLAN)
        exigirRegistrados(d.consulta, registro, votos)
        return { personas: registro.personas.length, votos: votos.length }
      },
      /** Paso 1: verifica los votos y firma que acepta ese conjunto y ningún otro que se superponga. */
      async firmar(bloque: BloquePendiente): Promise<void> {
        const c = await conClave()
        await pedir(`custodio/bloques/${bloque.numero}/aval`, d.ficha, await c.avalar(await bajar(bloque)))
      },
      /** Paso 2: comprueba las firmas de los demás y entrega su parte. Devuelve si con ella el bloque quedó abierto. */
      async abrir(bloque: BloquePendiente): Promise<boolean> {
        const c = await conClave()
        const estado = (await estadoDeBloques()).find((b) => b.numero === bloque.numero)
        const parte = await c.abrir((await bajar(bloque)).map((v) => v.voto), estado?.avales ?? [])
        return (await pedir(`custodio/bloques/${bloque.numero}`, d.ficha, parte)).abierto
      },
      async tablas(): Promise<PlanPendiente | null> {
        const { plan } = (await pedir('custodio/tablas', d.ficha)) as { plan: { bloques: number[]; tablas: Tabla[]; avales: Aval[] } | null }
        if (!plan) return null
        const paso = !firmado(plan.avales) ? 'firmar' : listo(plan.avales) ? 'abrir' : 'esperar'
        return { bloques: plan.bloques, tablas: plan.tablas, paso, faltan: sinFirmar(plan.avales) }
      },
      /** Baja todos los votos, revisa que las tablas no aíslen a nadie y las firma. Acepta un solo plan. */
      async firmarTablas({ bloques, tablas }: PlanPendiente): Promise<void> {
        const c = await conClave()
        await pedir('custodio/tablas/aval', d.ficha, await c.avalarTablas({ bloques: await bajarTodos(bloques), tablas }))
      },
      async abrirTablas({ bloques, tablas }: PlanPendiente): Promise<boolean> {
        const c = await conClave()
        const { plan } = (await pedir('custodio/tablas', d.ficha)) as { plan: { avales: Aval[] } | null }
        const votos = (await bajarTodos(bloques)).map((b) => b.map((v) => v.voto))
        return (await pedir('custodio/tablas', d.ficha, { partes: await c.abrirTablas({ bloques: votos, tablas }, plan?.avales ?? []) })).publicado
      },
      cerrar,
    }
  } catch (error) {
    cerrar()
    throw error
  }
}

/** Un corte pasajero: conviene reintentar. */
export class SinConexion extends Error {}

export const porHttp = (servidor: string): Pedir => async (ruta, ficha, cuerpo) => {
  const r = await fetch(new URL(`/api/votacion/${ruta}`, servidor), {
    headers: { ...(ficha && { authorization: `Bearer ${ficha}` }), ...(cuerpo && { 'content-type': 'application/json' }) },
    ...(cuerpo && { method: 'POST', body: JSON.stringify(cuerpo) }),
    signal: AbortSignal.timeout(120_000),
  }).catch(() => {
    throw new SinConexion(`No se pudo conectar con ${servidor}`)
  })
  const datos = await r.json().catch(() => {
    throw new SinConexion(`${servidor} no está funcionando bien en este momento. Probá de nuevo en unos minutos: no se pierde nada`)
  })
  if (!r.ok) throw new Error(datos.mensaje ?? `Error ${r.status}`)
  return datos
}
