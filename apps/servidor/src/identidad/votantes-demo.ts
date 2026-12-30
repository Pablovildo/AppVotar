// Solo demo: cuentas de personas inventadas, para que los votos ficticios tengan sexo, edad y domicilio.
import type { Consulta } from '@appvotar/cripto'
import { randomBytes, randomInt, type KeyObject } from 'node:crypto'
import type { Bd } from '../bd.ts'
import { habilitar } from '../permisos.ts'
import { anotarHabilitado, motivoDeRechazo, seudonimoDe } from './servicio.ts'

const LUGARES: Record<string, string[]> = {
  'Buenos Aires': ['La Plata', 'Mar del Plata', 'Quilmes', 'Bahía Blanca'], Córdoba: ['Córdoba', 'Río Cuarto', 'Villa María'],
  'Santa Fe': ['Rosario', 'Santa Fe'], Salta: ['Salta', 'Cafayate'], Mendoza: ['Mendoza', 'San Rafael'], 'Río Negro': ['Bariloche'], Misiones: ['Posadas'],
}
const elegir = <T,>(lista: readonly T[]): T => lista[randomInt(lista.length)]!
/** Los primeros de la lista salen más seguido, como las provincias y ciudades grandes. */
const elegirPrimeros = <T,>(lista: readonly T[]): T => lista[Math.floor(Math.random() ** 2 * lista.length)]!

export const fabricaDeVotantes = (bd: Bd, claveSeudonimos: Buffer, claveFirma: KeyObject) => async (consulta: Consulta, cantidad: number) => {
  const { id, requisitos } = consulta.config
  const votantes: { seudonimo: string; edad: number; habilitar(clave: string): string }[] = []
  await bd.transaccion(async (q) => {
    while (votantes.length < cantidad) {
      const pedido = requisitos.lugares.length ? elegir(requisitos.lugares) : undefined
      const provincia = pedido?.provincia ?? elegirPrimeros(Object.keys(LUGARES))
      const ciudad = pedido?.ciudad || elegirPrimeros(LUGARES[provincia] ?? ['Ciudad Ejemplo', 'Villa Prueba'])
      const edad = randomInt(requisitos.edadMinima, Math.max(86, requisitos.edadMinima + 1))
      const nacimiento = `${new Date().getUTCFullYear() - edad - 1}-12-31`
      if (motivoDeRechazo(requisitos, { nacimiento, ciudad, provincia })) continue
      const dniHmac = `demo-${randomBytes(16).toString('hex')}`
      await q.consultar(
        `INSERT INTO cuentas (dni_hmac, email, clave_hash, sexo, nacimiento, ciudad, provincia) VALUES ($1, $2, 'sin-ingreso', $3, $4, $5, $6)`,
        [dniHmac, `${dniHmac}@ejemplo.test`, Math.random() < 0.02 ? 'X' : elegir(['F', 'M']), nacimiento, ciudad, provincia])
      const seudonimo = seudonimoDe(claveSeudonimos, dniHmac, id)
      await anotarHabilitado(q, id, seudonimo)
      votantes.push({ seudonimo, edad, habilitar: (clave) => habilitar(claveFirma, consulta.huella, seudonimo, clave) })
    }
  })
  return votantes
}
