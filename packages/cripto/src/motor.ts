// Permite enchufar un verificador más rápido sin que el resto del código cambie. Lo instala rapido.ts, solo en Node:
// en el navegador, y si el rápido falla, se usa la versión de referencia.
import type { Conjunto, ParteApertura } from './apertura.ts'
import type { Cifrado } from './base.ts'
import type { Consulta } from './consulta.ts'
import type { Voto } from './voto.ts'

export type Motor = {
  /** Suma cifrada por opción, o `null` si algún voto no es válido. Un error significa que no se pudo verificar. */
  verificar(consulta: Consulta, votos: readonly Voto[]): Promise<Cifrado[] | null>
  /** `filas[i]` son los cifrados de un voto; cada grupo dice qué filas suma. */
  sumar(filas: readonly (readonly Cifrado[])[], grupos: readonly (readonly number[])[]): Promise<Cifrado[][]>
  /** `clave` es la de verificación de ese custodio. */
  verificarParte(consulta: Consulta, conjunto: Conjunto, parte: ParteApertura, clave: string): Promise<boolean>
  /** Total de cada suma, juntando partes ya verificadas. Un error si alguno pasa de `cantidad`. */
  combinar(conjunto: Conjunto, partes: readonly ParteApertura[]): Promise<number[]>
}

let motor: Motor | undefined
export const usarMotor = (m: Motor | undefined): void => void (motor = m)

/** Ante cualquier falla del motor se repite todo con la versión de referencia: más lento, nunca menos seguro. */
export async function conMotor<T>(rapido: (m: Motor) => Promise<T>, lento: () => T | Promise<T>): Promise<T> {
  if (motor)
    try {
      return await rapido(motor)
    } catch (error) {
      console.error('Falló el verificador rápido. Se usa el de referencia.', (error as Error)?.message)
    }
  return lento()
}
