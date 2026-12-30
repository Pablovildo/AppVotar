import Fastify, { type FastifyInstance } from 'fastify'
import limite from '@fastify/rate-limit'

/** Error con un mensaje pensado para la persona que usa la aplicación. */
export class Aviso extends Error {
  constructor(readonly statusCode: number, mensaje: string, readonly codigo?: string) {
    super(mensaje)
  }
}

/**
 * Base común de los servicios. El registro de pedidos está apagado a propósito:
 * guardar IP, hora o contenido permitiría relacionar personas con votos.
 */
export async function configurar(app: FastifyInstance, maximoPorMinuto: number): Promise<void> {
  // El conteo por IP vive en memoria un minuto y no se guarda.
  await app.register(limite, { max: maximoPorMinuto, timeWindow: '1 minute' })
  app.addHook('onSend', async (_pedido, respuesta) => void respuesta.header('cache-control', 'no-store'))
  app.setErrorHandler((error: any, _pedido, respuesta) => {
    if (error instanceof Aviso) return respuesta.code(error.statusCode).send({ mensaje: error.message, codigo: error.codigo })
    if (error.statusCode === 429) return respuesta.code(429).send({ mensaje: 'Demasiados intentos. Esperá un minuto y probá de nuevo.' })
    if (error.statusCode >= 400 && error.statusCode < 500)
      return respuesta.code(error.statusCode).send({ mensaje: 'Revisá los datos ingresados.' })
    // Solo la ubicación del error: el mensaje podría incluir datos personales.
    console.error('Error interno', error?.code ?? error?.name, String(error?.stack ?? '').split('\n').slice(-6).join('\n'))
    return respuesta.code(500).send({ mensaje: 'Tuvimos un problema. Probá de nuevo en unos minutos.' })
  })
}

/** `proxies`: cuántos hay delante. Sin ese dato, detrás de uno todas las personas parecen una sola y comparten el límite. */
export const crearFastify = (proxies = 0) =>
  Fastify({
    trustProxy: (_direccion, salto) => salto < proxies,
    logger: false,
    bodyLimit: 256 * 1024,
    // Estricto: un dato de más se rechaza, no se descarta ni se convierte.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })

export const objeto = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
export const texto = (maxLength: number, extra: object = {}) => ({ type: 'string', minLength: 1, maxLength, ...extra })
