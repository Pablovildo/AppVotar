// Corre en el equipo del custodio. Desconfía del servidor: usa su propia copia de la consulta.
import { Custodio, type Consulta, type Memoria, type Voto } from '@appvotar/cripto'
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'

/** Archivo secreto que recibe cada custodio al crearse la consulta. */
export type Credencial = {
  readonly numero: number
  readonly ficha: string
  readonly consulta: Consulta
  readonly partes: readonly { readonly de: number; readonly para: number; readonly valor: string }[]
}
export type BloquePendiente = { numero: number; cantidad: number }
/** Hace un pedido al servicio de votación, con la credencial indicada. */
export type Pedir = (ruta: string, ficha: string, cuerpo?: object) => Promise<any>

/** Cada línea es una apertura: ["id de apertura", ["voto", …]]. Solo se agrega, nunca se reescribe. */
export function memoriaEnArchivo(ruta: string): Memoria {
  return {
    async leer() {
      if (!existsSync(ruta)) return []
      // Un archivo dañado detiene todo a propósito: seguir sin memoria sería inseguro.
      return readFileSync(ruta, 'utf8').split('\n').filter(Boolean).flatMap((linea) => {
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
    },
  }
}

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

export async function abrirHerramienta(archivo: string, pedir: Pedir) {
  const cerrar = tomarTurno(`${archivo}.turno`)
  try {
    const c = JSON.parse(readFileSync(archivo, 'utf8')) as Credencial
    const custodio = await Custodio.crear(
      c.numero, c.consulta, c.partes.map((p) => ({ ...p, valor: BigInt(p.valor) })), memoriaEnArchivo(`${archivo}.abiertos`))
    return {
      numero: c.numero,
      titulo: c.consulta.config.titulo,
      async pendientes(): Promise<BloquePendiente[]> {
        const bloques = (await pedir('custodio/bloques', c.ficha)) as (BloquePendiente & { entregado: boolean; abierto: boolean })[]
        return bloques.filter((b) => !b.entregado && !b.abierto).map(({ numero, cantidad }) => ({ numero, cantidad }))
      },
      /** Verifica, suma y entrega la parte. Devuelve si con ella el bloque quedó publicado. */
      async abrir(bloque: BloquePendiente): Promise<boolean> {
        const { votos } = (await pedir(`custodio/bloques/${bloque.numero}`, c.ficha)) as { votos: Voto[] }
        if (votos.length !== bloque.cantidad) throw new Error('El servidor entregó una cantidad de votos distinta a la anunciada')
        const r = await pedir(`custodio/bloques/${bloque.numero}`, c.ficha, await custodio.abrir(votos))
        return r.abierto
      },
      cerrar,
    }
  } catch (error) {
    cerrar()
    throw error
  }
}

export const porHttp = (servidor: string): Pedir => async (ruta, ficha, cuerpo) => {
  const r = await fetch(new URL(`/api/votacion/${ruta}`, servidor), {
    headers: { authorization: `Bearer ${ficha}`, ...(cuerpo && { 'content-type': 'application/json' }) },
    ...(cuerpo && { method: 'POST', body: JSON.stringify(cuerpo) }),
  })
  const datos = await r.json()
  if (!r.ok) throw new Error(datos.mensaje ?? `Error ${r.status}`)
  return datos
}
