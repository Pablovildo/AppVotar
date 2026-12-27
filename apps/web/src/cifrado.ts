// Se descarga aparte de las pantallas: la página aparece antes y esto llega mientras la persona lee.
import { cifrarVoto, comprobante, prepararClave, verificarConsulta, type Consulta, type Voto } from '@appvotar/cripto'

/** Deja hecho todo lo que no depende de la elección, para que votar sea instantáneo. */
export async function preparar(consulta: Consulta): Promise<void> {
  await verificarConsulta(consulta)
  prepararClave(consulta.clavePublica)
}

export async function cifrar(consulta: Consulta, seudonimo: string, elecciones: Record<string, string>): Promise<{ voto: Voto; codigo: string }> {
  await verificarConsulta(consulta) // Si ya se verificó este mismo contenido, no cuesta nada.
  const voto = await cifrarVoto(consulta, seudonimo, elecciones)
  return { voto, codigo: comprobante(voto) }
}
