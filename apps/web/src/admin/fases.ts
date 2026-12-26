import type { Fase } from './api.ts'

export const FASES: Record<Fase, string> = {
  borrador: 'Borrador', claves: 'Esperando a los custodios', publicada: 'Publicada', programada: 'Programada', abierta: 'Abierta',
  cerrando: 'Cerrando', cerrada: 'Cerrada', cancelada: 'Cancelada',
}
