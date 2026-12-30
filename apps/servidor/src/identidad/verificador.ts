/** Datos que devuelve la verificación. El nombre se muestra una vez y no se guarda. */
export type Persona = {
  nombre: string
  sexo: string
  nacimiento: string // AAAA-MM-DD
  ciudad: string
  provincia: string
}
export type Verificacion = { ok: true; persona: Persona } | { ok: false; motivo: string }

/**
 * Contrato que deberá cumplir RENAPER o un proveedor. La implementación real recibirá
 * también las fotos, en memoria, y no debe escribirlas en disco, base ni registros.
 */
export interface VerificadorIdentidad {
  verificar(dni: string): Promise<Verificacion>
}

const NOMBRES = ['Ana', 'Luis', 'Marta', 'Diego', 'Sofía', 'Jorge', 'Elena', 'Pablo', 'Lucía', 'Raúl']
const APELLIDOS = ['Ficticio', 'Ejemplo', 'Prueba', 'Muestra', 'Simulado', 'Modelo', 'Ensayo']
const LUGARES = [
  ['La Plata', 'Buenos Aires'], ['Córdoba', 'Córdoba'], ['Rosario', 'Santa Fe'], ['Salta', 'Salta'],
  ['Bariloche', 'Río Negro'], ['Posadas', 'Misiones'], ['Ushuaia', 'Tierra del Fuego'],
] as const

/**
 * Simulador. Solo acepta números 99.000.000 a 99.999.999, reservados para personas inventadas,
 * así nadie carga un DNI real por error. El mismo número da siempre la misma persona.
 * Terminados en 00: la selfie no coincide. En 01: documento no vigente. En 02: persona de 15 años.
 */
export class Simulador implements VerificadorIdentidad {
  async verificar(dni: string): Promise<Verificacion> {
    if (!/^99\d{6}$/.test(dni)) return { ok: false, motivo: 'En la demo solo se aceptan los DNI de prueba, que empiezan con 99.' }
    const n = Number(dni)
    const caso = n % 100
    if (caso === 0) return { ok: false, motivo: 'La selfie no coincide con la foto del documento. Probá con más luz y sin anteojos.' }
    if (caso === 1) return { ok: false, motivo: 'El documento no está vigente. Usá el último ejemplar que tramitaste.' }
    const anio = caso === 2 ? new Date().getUTCFullYear() - 15 : 1940 + (n % 67)
    const [ciudad, provincia] = LUGARES[n % LUGARES.length]!
    return {
      ok: true,
      persona: {
        nombre: `${NOMBRES[n % NOMBRES.length]} ${APELLIDOS[Math.floor(n / 10) % APELLIDOS.length]}`,
        sexo: ['F', 'M', 'X'][n % 3]!,
        nacimiento: `${anio}-01-15`,
        ciudad,
        provincia,
      },
    }
  }
}
