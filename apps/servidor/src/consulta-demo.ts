import { EN_BLANCO, type ConfigConsulta } from '@appvotar/cripto'
import { abrirHerramienta, sumarse, type Pedir } from '@appvotar/custodio'
import type { FastifyInstance } from 'fastify'
import { Aviso } from './http.ts'
import type { Bd } from './bd.ts'
import { guardarBorrador, pedirClaves, publicar, type Invitacion } from './votacion/consultas.ts'

const DIA = 24 * 3600_000
export const configDemo = (habilita: string, n = 1): ConfigConsulta => ({
  id: n === 1 ? 'terreno-estacion' : `terreno-estacion-${n}`,
  titulo: `¿Qué hacemos con el terreno de la estación?${n === 1 ? '' : ` (ronda ${n})`}`,
  descripcion: 'El terreno está vacío hace diez años. Queremos saber qué preferís antes de armar el proyecto.',
  organizador: 'Vecinos de la Estación (ficticio)',
  preguntas: [{
    id: 'destino',
    texto: '¿Qué te gustaría que se construya?',
    opciones: ['Una plaza', 'Una biblioteca', 'Un centro deportivo', EN_BLANCO],
  }],
  ordenAleatorio: false,
  abre: new Date(Date.now() - 60_000).toISOString(),
  cierra: new Date(Date.now() + 30 * DIA).toISOString(),
  requisitos: { edadMinima: 18, lugares: [] },
  tamanioBloque: 50,
  desagregacion: { dimensiones: ['sexo', 'edad', 'provincia', 'ciudad'], minimo: 50 },
  custodios: 3,
  nombresCustodios: ['Escribana Ejemplo', 'Universidad Ficticia', 'ONG de Prueba'],
  umbral: 2,
  avales: 3,
  habilita,
})

/** Pasa por la misma puerta que un custodio real, sin salir del proceso. */
export const pedirInterno = (app: FastifyInstance): Pedir => async (ruta, ficha, cuerpo) => {
  const r = await app.inject({
    method: cuerpo ? 'POST' : 'GET', url: `/api/votacion/${ruta}`,
    headers: { authorization: `Bearer ${ficha}` }, ...(cuerpo && { payload: cuerpo }),
  })
  if (r.statusCode !== 200) throw new Aviso(r.statusCode, r.json().mensaje)
  return r.json()
}

/** Hace avanzar a los custodios simulados. Dan por bueno el código: en la vida real lo comparan personas. */
export async function simularCustodios(pedir: Pedir, archivos: string[]): Promise<boolean> {
  let listos = 0
  for (let vuelta = 0; vuelta < 3; vuelta++) {
    listos = 0
    for (const archivo of archivos) {
      const h = await abrirHerramienta(archivo, pedir)
      try {
        if ((await h.ceremonia(async () => true)).paso === 'lista') listos++
      } finally {
        h.cerrar()
      }
    }
  }
  return listos === archivos.length
}

export const inscribirSimulado = (pedir: Pedir, archivo: string, i: Invitacion, servidor = 'http://localhost:8080') =>
  sumarse({ archivo, servidor, invitacion: i.invitacion, pedir, aceptar: async () => true })

/** Crea y publica una consulta completa con custodios simulados. */
export async function crearConsultaSimulada(
  bd: Bd, app: FastifyInstance, config: ConfigConsulta, archivoCustodio: (consulta: string, n: number) => string,
  servidor?: string,
) {
  const pedir = pedirInterno(app)
  const invitaciones = await bd.transaccion(async (q) => {
    await guardarBorrador(q, config)
    return pedirClaves(q, config.id)
  })
  const archivos = invitaciones.map((i) => archivoCustodio(config.id, i.numero))
  for (const [n, i] of invitaciones.entries()) await inscribirSimulado(pedir, archivos[n]!, i, servidor)
  if (!(await simularCustodios(pedir, archivos))) throw new Error('No se completó la ceremonia de claves')
  return bd.transaccion((q) => publicar(q, config.id))
}
