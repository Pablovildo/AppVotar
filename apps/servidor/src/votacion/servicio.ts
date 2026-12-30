import '@appvotar/cripto/rapido' // Verifica los votos en otros hilos: el servidor sigue respondiendo mientras tanto.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { KeyObject } from 'node:crypto'
import {
  comprobante, verificarCredencial, verificarVoto,
  type AporteClave, type Aval, type ConfigConsulta, type Consulta, type Credencial, type ParteApertura, type Voto, type VotoFirmado,
} from '@appvotar/cripto'
import type { Bd } from '../bd.ts'
import { Aviso, configurar, objeto, texto } from '../http.ts'
import { leerPermiso, type Permiso } from '../permisos.ts'
import {
  buscarConsulta, confirmarClave, custodioPorFicha, FASE, inscribirCustodio, leerCeremonia, leerInvitacion, prepararVotacion, recibirSobres,
} from './consultas.ts'
import { armarBloques, bloquesParaCustodio, leerComprobantes, leerResultados, recibirAval, recibirParte, votosDelBloque } from './escrutinio.ts'
import { avanzarCierres, leerGrupos, leerRegistro, planParaCustodio, recibirAvalDelPlan, recibirPartesDelPlan, type PedirGrupos, type PedirRegistro } from './tablas.ts'

export type OpcionesVotacion = {
  bd: Bd; pedirGrupos: PedirGrupos; pedirRegistro: PedirRegistro
  /** Clave pública de identidad: con ella se comprueban los permisos. */
  clavePermisos: KeyObject
  /** Clave pública propia, para que identidad reconozca los pedidos. Solo con los servicios separados. */
  clavePropia?: string
  maximoPorMinuto?: number
}

const lista = (items: object, maxItems: number) => ({ type: 'array', items, minItems: 1, maxItems })
const HEX = texto(64, { pattern: '^[0-9a-f]+$' })
const PRUEBA = objeto({ d: HEX, r: HEX })
// Forma exacta: no se puede agregar nada, ni por error la opción elegida.
const VOTO = objeto({
  id: texto(64),
  consulta: HEX,
  respuestas: lista(objeto({
    pregunta: texto(64),
    opciones: lista(objeto({ cifrado: objeto({ c1: HEX, c2: HEX }), prueba: lista(PRUEBA, 2) }), 50),
    pruebaSuma: PRUEBA,
  }), 20),
})
const PERMISO = texto(1000)
const CLAVE = texto(64, { pattern: '^[0-9a-f]{64}$' })
const FIRMA = texto(128, { pattern: '^[0-9a-f]{128}$' })
const CREDENCIAL = objeto({ clave: CLAVE, habilitacion: FIRMA, firma: FIRMA })
const AVAL = objeto({ custodio: { type: 'integer' }, apertura: CLAVE, firma: FIRMA })
const PARTE = objeto({
  custodio: { type: 'integer' },
  apertura: HEX,
  valores: lista(objeto({ parte: objeto({ index: { type: 'integer' }, value: HEX }), prueba: PRUEBA }), 1000),
})
const APORTE = objeto({
  custodio: { type: 'integer' },
  firma: CLAVE,
  compromisos: lista(HEX, 20),
  pruebas: lista(PRUEBA, 20),
})
const FICHA = texto(100, { pattern: '^[\\w-]{20,}$' })
const B64 = texto(500, { pattern: '^[\\w-]+$' })

/** Verifica y guarda un voto. Devuelve false si la persona ya había votado o la consulta cerró. */
export async function guardarVoto(bd: Bd, consulta: Consulta, seudonimo: string, { voto, credencial }: VotoFirmado): Promise<boolean> {
  if (voto.id !== seudonimo || !verificarCredencial(consulta, { voto, credencial }) || !(await verificarVoto(consulta, voto)))
    throw new Aviso(422, 'El voto llegó dañado y no se registró. Probá de nuevo.')
  // La clave primaria garantiza un solo voto aunque lleguen dos pedidos a la vez.
  // FOR SHARE hace que el armado de bloques y el cierre esperen a los votos en curso.
  const filas = await bd.consultar(
    `INSERT INTO votos (consulta_id, seudonimo, comprobante, voto, credencial)
     SELECT id, $2, $3, $4::jsonb, $5::jsonb FROM consultas
     WHERE id = $1 AND estado = 'publicada' AND now() >= abre AND now() < cierra FOR SHARE
     ON CONFLICT (consulta_id, seudonimo) DO NOTHING RETURNING 1`,
    [consulta.config.id, seudonimo, comprobante(voto), JSON.stringify(voto), JSON.stringify(credencial)])
  if (!filas.length) return false
  // El voto ya está a salvo: si esto falla, los bloques se arman con el próximo voto o al cierre.
  await armarBloques(bd, consulta).catch((e) => console.error('No se pudieron armar bloques', e?.code ?? e?.name))
  return true
}

export async function servicioVotacion(app: FastifyInstance, o: OpcionesVotacion): Promise<void> {
  const { bd } = o
  await configurar(app, o.maximoPorMinuto ?? 60)
  await prepararVotacion(bd)

  let cerrando = false
  const vencidas = async () => {
    if (cerrando) return
    cerrando = true
    await avanzarCierres(bd, o).catch((e) => console.error('No se pudo cerrar una consulta', e?.code ?? e?.name))
    cerrando = false
  }
  const reloj = setInterval(() => void vencidas(), 10_000).unref()
  app.addHook('onClose', async () => clearInterval(reloj))
  void vencidas()

  const buscar = (id: string) => buscarConsulta(bd, id)
  const validarPermiso = async (permiso: string): Promise<Permiso> => {
    try {
      return await leerPermiso(o.clavePermisos, permiso)
    } catch {
      throw new Aviso(401, 'El permiso para votar venció. Probá de nuevo.', 'permiso-vencido')
    }
  }
  const registrado = async (p: Permiso): Promise<string | null> => {
    const [v] = await bd.consultar('SELECT comprobante FROM votos WHERE consulta_id = $1 AND seudonimo = $2', [p.consulta, p.seudonimo])
    return v?.comprobante ?? null
  }

  app.get('/consultas', async () =>
    (await bd.consultar(
      `SELECT config, motivo, ${FASE} AS fase FROM consultas WHERE datos IS NOT NULL
       ORDER BY estado = 'publicada' DESC, numero DESC LIMIT 100`)).map((c) => {
      const { id, titulo, descripcion, organizador, abre, cierra, requisitos, desagregacion } = c.config as ConfigConsulta
      return { id, titulo, descripcion, organizador, abre, cierra, requisitos, desagregacion, fase: c.fase, motivo: c.motivo }
    }))

  app.get<{ Params: { id: string } }>('/consultas/:id', async ({ params }) => buscar(params.id))

  // Lo que miran todos a la vez se calcula una sola vez por cada cambio, aunque lo pidan miles.
  const compartidas = new Map<string, { version: string; texto: Promise<string> }>()
  const compartir = async (respuesta: FastifyReply, id: string, que: string, armar: (c: Awaited<ReturnType<typeof buscar>>) => Promise<object>) => {
    const c = await buscar(id)
    const [v] = await bd.consultar(
      `SELECT count(*) AS bloques, count(tanda) AS publicados, (SELECT count(*) FROM planes WHERE consulta_id = $1) AS planes, (SELECT count(*) FROM registros WHERE consulta_id = $1) AS registros,
         (SELECT count(resultado) FROM planes WHERE consulta_id = $1) AS tablas FROM bloques WHERE consulta_id = $1`, [id])
    // La versión se lee antes que los datos: lo guardado puede ser más nuevo que su versión, nunca más viejo.
    const version = JSON.stringify([c.fase, c.motivo, v])
    const llave = `${que} ${id}`
    let r = compartidas.get(llave)
    if (r?.version !== version) {
      if (compartidas.size >= 50) compartidas.clear()
      const nueva = { version, texto: armar(c).then((datos) => JSON.stringify(datos)) }
      compartidas.set(llave, (r = nueva))
      nueva.texto.catch(() => compartidas.get(llave) === nueva && compartidas.delete(llave))
    }
    return respuesta.type('application/json; charset=utf-8').send(await r!.texto)
  }

  app.get<{ Params: { id: string } }>('/consultas/:id/resultados', ({ params }, respuesta) =>
    compartir(respuesta, params.id, 'resultados', async ({ consulta, fase, motivo }) =>
      ({ ...(await leerResultados(bd, consulta)), grupos: await leerGrupos(bd, consulta), habilitados: (await leerRegistro(bd, params.id))?.personas.length ?? null, fase, motivo })))

  app.get<{ Params: { id: string } }>('/consultas/:id/comprobantes', ({ params }, respuesta) =>
    compartir(respuesta, params.id, 'comprobantes', async ({ consulta, fase }) => ({ consulta, fase, ...(await leerComprobantes(bd, consulta)) })))

  app.get<{ Params: { id: string } }>('/consultas/:id/registro', ({ params }, respuesta) =>
    compartir(respuesta, params.id, 'registro', async () => ({ registro: await leerRegistro(bd, params.id) })))
  if (o.clavePropia) app.get('/clave', async () => ({ publica: o.clavePropia }))

  // Permite saber si el voto quedó registrado después de un corte de conexión.
  app.post<{ Body: { permiso: string } }>(
    '/estado', { schema: { body: objeto({ permiso: PERMISO }) } },
    async ({ body }) => ({ comprobante: await registrado(await validarPermiso(body.permiso)) }))

  app.post<{ Body: { permiso: string; voto: Voto; credencial: Credencial } }>(
    '/votos', { schema: { body: objeto({ permiso: PERMISO, voto: VOTO, credencial: CREDENCIAL }) } },
    async ({ body: { permiso, voto, credencial } }) => {
      const p = await validarPermiso(permiso)
      const codigo = comprobante(voto)
      const yaVoto = (previo: string) => {
        // Reenviar el mismo voto cifrado es un reintento, no un segundo voto.
        if (previo === codigo) return { comprobante: codigo }
        throw new Aviso(409, 'Ya votaste en esta consulta. Tu primer voto es el que vale.', 'ya-voto')
      }
      const previo = await registrado(p)
      if (previo) return yaVoto(previo)

      const { consulta } = await buscar(p.consulta)
      if (await guardarVoto(bd, consulta, p.seudonimo, { voto, credencial })) return { comprobante: codigo }
      const ganador = await registrado(p)
      if (ganador) return yaVoto(ganador)
      throw (await buscar(p.consulta)).fase === 'programada'
        ? new Aviso(409, 'La consulta todavía no abrió.', 'cerrada')
        : new Aviso(409, 'La consulta ya no recibe votos.', 'cerrada')
    })

  // --- Custodios. La credencial da acceso a los votos cifrados; abrirlos exige además la clave.
  const custodioActual = (pedido: FastifyRequest) =>
    custodioPorFicha(bd, /^Bearer (\S{1,100})$/.exec(pedido.headers.authorization ?? '')?.[1] ?? '')
  /** Mientras no se publique, el custodio no tiene nada para abrir. No es un error. */
  const sinPublicar = async (pedido: FastifyRequest) =>
    (await bd.consultar(`SELECT 1 FROM consultas WHERE id = $1 AND estado = 'claves'`, [(await custodioActual(pedido)).consultaId])).length > 0
  const conConsulta = async (pedido: FastifyRequest) => {
    const { numero, consultaId } = await custodioActual(pedido)
    const { consulta, fase } = await buscar(consultaId)
    if (fase === 'cancelada') throw new Aviso(409, 'La consulta fue cancelada. No se abren más votos.')
    return { numero, consulta }
  }

  app.post<{ Body: { invitacion: string } }>(
    '/custodio/invitacion', { schema: { body: objeto({ invitacion: FICHA }) } }, ({ body }) => leerInvitacion(bd, body.invitacion))
  app.post<{ Body: { invitacion: string; ficha: string; aporte: AporteClave; transporte: string } }>(
    '/custodio/inscripcion', { schema: { body: objeto({ invitacion: FICHA, ficha: FICHA, aporte: APORTE, transporte: B64 }) } },
    async ({ body }) => {
      await inscribirCustodio(bd, body)
      return {}
    })
  app.get('/custodio/ceremonia', async (pedido) => {
    const c = await custodioActual(pedido)
    return leerCeremonia(bd, c.consultaId, c.numero)
  })
  app.post<{ Body: { sobres: { para: number; sobre: { enc: string; ct: string } }[] } }>(
    '/custodio/sobres',
    { schema: { body: objeto({ sobres: lista(objeto({ para: { type: 'integer' }, sobre: objeto({ enc: B64, ct: B64 }) }), 20) }) } },
    async (pedido) => {
      const c = await custodioActual(pedido)
      await recibirSobres(bd, c.consultaId, c.numero, pedido.body.sobres)
      return {}
    })
  app.post<{ Body: { huella: string } }>(
    '/custodio/confirmacion', { schema: { body: objeto({ huella: HEX }) } }, async (pedido) => {
      const c = await custodioActual(pedido)
      await confirmarClave(bd, c.consultaId, c.numero, pedido.body.huella)
      return {}
    })

  const numeroDeBloque = (s: string) => {
    if (!/^[1-9]\d{0,8}$/.test(s)) throw new Aviso(404, 'No encontramos ese bloque.')
    return Number(s)
  }

  // Lo firma identidad: no importa que llegue por acá.
  app.get('/custodio/registro', async (pedido) => ({ registro: await leerRegistro(bd, (await custodioActual(pedido)).consultaId) }))
  app.get('/custodio/tablas', async (pedido) => {
    if (await sinPublicar(pedido)) return { plan: null }
    const c = await conConsulta(pedido)
    return { plan: await planParaCustodio(bd, c.consulta, c.numero) }
  })
  app.post<{ Body: { partes: ParteApertura[] } }>(
    '/custodio/tablas', { bodyLimit: 32 * 1024 * 1024, schema: { body: objeto({ partes: lista(PARTE, 800) }) } }, async (pedido) => {
      const c = await conConsulta(pedido)
      return { publicado: await recibirPartesDelPlan(bd, c.consulta, c.numero, pedido.body.partes) }
    })
  const propio = (numero: number, aval: Aval) => {
    if (aval.custodio !== numero) throw new Aviso(422, 'La firma no corresponde a este custodio.')
    return aval
  }
  app.post<{ Body: Aval }>('/custodio/tablas/aval', { schema: { body: AVAL } }, async (pedido) => {
    const c = await conConsulta(pedido)
    await recibirAvalDelPlan(bd, c.consulta, propio(c.numero, pedido.body))
    return {}
  })
  app.post<{ Params: { n: string }; Body: Aval }>('/custodio/bloques/:n/aval', { schema: { body: AVAL } }, async (pedido) => {
    const c = await conConsulta(pedido)
    await recibirAval(bd, c.consulta, numeroDeBloque(pedido.params.n), propio(c.numero, pedido.body))
    return {}
  })
  app.get('/custodio/bloques', async (pedido) => {
    if (await sinPublicar(pedido)) return []
    const c = await conConsulta(pedido)
    return bloquesParaCustodio(bd, c.consulta, c.numero)
  })
  // Para las tablas, el custodio baja todos los bloques seguidos: necesita un límite más alto.
  app.get<{ Params: { n: string } }>('/custodio/bloques/:n', { config: { rateLimit: { max: 2000 } } }, async (pedido) => {
    const c = await conConsulta(pedido)
    return { votos: await votosDelBloque(bd, c.consulta, numeroDeBloque(pedido.params.n)) }
  })
  app.post<{ Params: { n: string }; Body: ParteApertura }>(
    '/custodio/bloques/:n', { schema: { body: PARTE } }, async (pedido) => {
      const c = await conConsulta(pedido)
      if (pedido.body.custodio !== c.numero) throw new Aviso(422, 'La parte no corresponde a este custodio.')
      return { abierto: await recibirParte(bd, c.consulta, numeroDeBloque(pedido.params.n), pedido.body) }
    })
}
