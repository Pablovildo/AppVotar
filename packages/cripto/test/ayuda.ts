import '../src/rapido.ts' // Las demás pruebas usan el verificador rápido, como en el servidor. Ver rapido.test.ts.
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import {
  cifrarVoto, congelarConsulta, Custodio, EN_BLANCO, firmarVoto, generarAporte, mensajeHabilitacion, nuevaClaveDeFirma,
  type ConfigConsulta, type Consulta, type Memoria, type ParteApertura, type Voto, type VotoFirmado,
} from '../src/index.ts'

/** Hace de servicio de identidad. */
export const identidad = nuevaClaveDeFirma()
export function firmar(consulta: Consulta, voto: Voto, quien = identidad): VotoFirmado {
  const clave = nuevaClaveDeFirma()
  const habilitacion = ed25519.sign(mensajeHabilitacion(consulta.huella, voto.id, clave.publica), hexToBytes(quien.privada))
  return firmarVoto(consulta, voto, clave, bytesToHex(habilitacion))
}
/** Todos firman y después cada uno entrega su parte. */
export async function abrirEntre(custodios: readonly Custodio[], firmados: readonly VotoFirmado[]): Promise<ParteApertura[]> {
  const avales = await Promise.all(custodios.map((c) => c.avalar(firmados)))
  return Promise.all(custodios.map((c) => c.abrir(firmados.map((v) => v.voto), avales)))
}

export const config: ConfigConsulta = {
  id: 'plaza',
  titulo: 'Terreno de la estación',
  descripcion: '',
  organizador: 'Prueba',
  preguntas: [
    { id: 'p1', texto: '¿Qué hacemos con el terreno?', opciones: ['Plaza', 'Biblioteca', EN_BLANCO] },
    { id: 'p2', texto: '¿Cuándo empezamos?', opciones: ['Este año', 'El próximo', EN_BLANCO] },
  ],
  ordenAleatorio: false,
  abre: '2030-01-01T00:00:00.000Z',
  cierra: '2030-02-01T00:00:00.000Z',
  requisitos: { edadMinima: 18, lugares: [] },
  nombresCustodios: ['Ana', 'Beto', 'Caro'],
  tamanioBloque: 50,
  desagregacion: { dimensiones: ['sexo', 'edad'], minimo: 50 },
  custodios: 3,
  umbral: 2,
  avales: 3,
  habilita: identidad.publica,
}

export const memoriaVacia = (): Memoria => {
  const filas: [string, string][] = []
  return { leer: async () => filas, anotar: async (votos, apertura) => void filas.push(...votos.map((v) => [v, apertura] as [string, string])) }
}

export async function preparar(c: ConfigConsulta = config) {
  const generados = await Promise.all(
    Array.from({ length: c.custodios }, (_, i) => generarAporte(c.id, i + 1, c.custodios, c.umbral)),
  )
  const consulta = await congelarConsulta(c, generados.map((g) => g.aporte))
  const partesPara = (n: number) => generados.flatMap((g) => g.partes).filter((p) => p.para === n)
  const crear = (n: number, memoria = memoriaVacia(), c = consulta) => Custodio.crear(n, c, partesPara(n), generados[n - 1]!.claveFirma, memoria)
  const custodios = await Promise.all(generados.map((_, i) => crear(i + 1)))
  return { consulta, custodios, partesPara, crear }
}

export const eleccion = (i: number) => ({
  p1: i % 5 === 0 ? EN_BLANCO : i % 2 === 0 ? 'Plaza' : 'Biblioteca',
  p2: i % 3 === 0 ? 'Este año' : 'El próximo',
})
export const contar = (desde: number, hasta: number) => {
  const r = { p1: { Plaza: 0, Biblioteca: 0, [EN_BLANCO]: 0 }, p2: { 'Este año': 0, 'El próximo': 0, [EN_BLANCO]: 0 } }
  for (let i = desde; i < hasta; i++) {
    const e = eleccion(i)
    r.p1[e.p1 as 'Plaza']++
    r.p2[e.p2 as 'Este año']++
  }
  return r
}

/** Consulta con votos ya emitidos y una fábrica de custodios sin memoria previa. */
export async function prepararVotos(cantidad: number) {
  const base = await preparar()
  const votos = await Promise.all(Array.from({ length: cantidad }, (_, i) => cifrarVoto(base.consulta, `voto-${i}`, eleccion(i))))
  const firmados = votos.map((v) => firmar(base.consulta, v))
  const nuevos = () => Promise.all([1, 2, 3].map((n) => base.crear(n)))
  return { ...base, votos, firmados, nuevos }
}
