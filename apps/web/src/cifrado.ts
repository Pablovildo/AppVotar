// Se descarga aparte de las pantallas: la página aparece antes y esto llega mientras la persona lee.
import {
  cifrarVoto, comprobante, firmarVoto, nuevaClaveDeFirma, prepararClave, verificarConsulta, type Consulta, type VotoFirmado,
} from '@appvotar/cripto'
import type { Permiso } from './api.ts'

/** Deja hecho todo lo que no depende de la elección, para que votar sea instantáneo. */
export async function preparar(consulta: Consulta): Promise<void> {
  await verificarConsulta(consulta)
  prepararClave(consulta.clavePublica)
}

/**
 * Cifra el voto y lo firma con una clave de un solo uso que nace y muere acá. Identidad la habilita sin ver el voto,
 * y quien recibe el voto no puede fabricar otro.
 */
export async function cifrar(
  consulta: Consulta, elecciones: Record<string, string>, pedirPermiso: (clave: string) => Promise<Permiso>,
): Promise<{ permiso: string; cifrado: { firmado: VotoFirmado; codigo: string } }> {
  await verificarConsulta(consulta) // Si ya se verificó este mismo contenido, no cuesta nada.
  const clave = nuevaClaveDeFirma()
  const { seudonimo, permiso, habilitacion } = await pedirPermiso(clave.publica)
  const voto = await cifrarVoto(consulta, seudonimo, elecciones)
  return { permiso, cifrado: { firmado: firmarVoto(consulta, voto, clave, habilitacion!), codigo: comprobante(voto) } }
}
