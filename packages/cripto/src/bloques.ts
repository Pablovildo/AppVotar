/** Rango de votos, en orden de llegada: desde (incluido) hasta (excluido). */
export type Rango = readonly [desde: number, hasta: number]

/**
 * Qué bloques se pueden publicar. Mientras la consulta está abierta siempre queda
 * retenido un bloque completo; al cerrar, absorbe a los votos sueltos.
 */
export function bloquesPublicables(votos: number, tamanio: number, cerrada: boolean): Rango[] {
  if (!Number.isSafeInteger(votos) || votos < 0 || !Number.isSafeInteger(tamanio) || tamanio < 1)
    throw new Error('Cantidades inválidas')
  const completos = Math.floor(votos / tamanio)
  if (completos === 0) return []
  const rangos: Rango[] = Array.from({ length: completos - 1 }, (_, i) => [i * tamanio, (i + 1) * tamanio])
  if (cerrada) rangos.push([(completos - 1) * tamanio, votos])
  return rangos
}
