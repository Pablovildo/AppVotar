import { useEffect, useState } from 'react'
import { api, type Resultados as Datos } from './api.ts'
import { PorGrupo } from './PorGrupo.tsx'
import { Error_, Pantalla, useAccion } from './ui.tsx'

export const numero = new Intl.NumberFormat('es-AR')
export const porcentaje = new Intl.NumberFormat('es-AR', { style: 'percent', maximumFractionDigits: 1 })
export const cuantos = (n: number) => `${numero.format(n)} ${n === 1 ? 'voto' : 'votos'}`

export function Resultados({ id, volver }: { id: string; volver: () => void }) {
  const [r, setR] = useState<Datos>()
  const { ocupado, error, ejecutar } = useAccion()
  const cargar = () => ejecutar(async () => setR(await api.resultados(id)))
  useEffect(() => void cargar(), [id])

  return (
    <Pantalla titulo={!r || r.fase !== 'cerrada' ? 'Resultados parciales' : r.enEspera ? 'Resultados en recuento' : 'Resultados finales'} volver={volver}>
      <Error_>{error}</Error_>
      {!r && !error && <p>Cargando…</p>}
      {r && <>
        <p><strong>{r.titulo}</strong></p>
        <p>{estado(r)}</p>
        {r.contados > 0 && r.preguntas.map((p) => (
          <section key={p.id} className="panel">
            <h2>{p.texto}</h2>
            <ul className="barras">
              {p.opciones.map((o) => (
                <li key={o.nombre}>
                  <span className="barra-nombre">{o.nombre}</span>
                  <span className="barra-valor"><strong>{porcentaje.format(o.votos / r.contados)}</strong> · {cuantos(o.votos)}</span>
                  <span className="barra" aria-hidden="true"><span style={{ width: `${(o.votos / r.contados) * 100}%` }} /></span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {(r.fase !== 'cerrada' || r.enEspera > 0 || (r.contados > 0 && r.grupos && !r.grupos.tablas)) && r.fase !== 'cancelada' &&
          <button type="button" className="secundario" aria-disabled={ocupado} onClick={cargar}>{ocupado ? 'Actualizando…' : 'Actualizar'}</button>}
        {r.fase === 'cerrada' && r.contados > 0 && r.grupos && <PorGrupo g={r.grupos} />}
        <h2>Cómo se cuentan</h2>
        <p>Los votos se suman cifrados, de a {numero.format(r.tamanioBloque)} o más. {r.umbral} custodios tienen que ponerse de acuerdo para abrir cada total, y antes {r.avales} tienen que firmar que vieron los mismos votos. Ningún voto se abre por separado.</p>
        <p>Custodios: {r.custodios.join(', ')}.</p>
        {r.habilitados !== null && <p>El servicio de identidad habilitó a {numero.format(r.habilitados)} {r.habilitados === 1 ? 'persona' : 'personas'}. Puede haber quienes empezaron y no votaron, pero nunca más votos que personas.</p>}
        {r.contados > 0 && <Comprobacion id={id} r={r} />}
        <p className="ayuda cortar">Huella de la consulta: {r.huella.slice(0, 24).toUpperCase().match(/.{4}/g)!.join('-')}. Los custodios ven la misma: si cambia, alguien modificó la consulta.</p>
      </>}
    </Pantalla>
  )
}

/** Recalcula los totales en el dispositivo a partir de lo que entregaron los custodios. */
function Comprobacion({ id, r }: { id: string; r: Datos }) {
  const { ocupado, error, ejecutar } = useAccion()
  const [ok, setOk] = useState<boolean>()
  useEffect(() => setOk(undefined), [r])
  return (
    <div role="status">
      {ok === undefined && <button type="button" className="secundario" aria-disabled={ocupado} onClick={() => ejecutar(async () => setOk(await (await import('./comprobar.ts')).comprobarTotales(await api.comprobantes(id), r, (await api.registro(id)).registro)))}>
        {ocupado ? 'Comprobando…' : 'Comprobar los totales'}
      </button>}
      {ok === true && <p className="bien"><strong>Los totales son correctos.</strong> Este dispositivo los recalculó con las pruebas de los custodios.</p>}
      {ok === false && <p className="aviso">No se pueden recalcular desde acá: algunos bloques se publicaron juntos y sin su prueba, para no revelar votos.</p>}
      <Error_>{error}</Error_>
    </div>
  )
}

function estado(r: Datos): string {
  if (r.fase === 'cancelada') return `La consulta fue cancelada. Motivo: ${r.motivo}. ${r.contados ? `Lo publicado hasta ese momento incluye ${cuantos(r.contados)}.` : 'No se publicaron resultados.'}`
  if (r.fase === 'cerrando') return 'La consulta acaba de cerrar. Estamos preparando el último bloque. Actualizá en unos segundos.'
  const abierta = r.fase === 'abierta'
  const espera = `Hay ${cuantos(r.enEspera)} más que se publican cuando estén listos los próximos totales.`
  if (r.contados + r.enEspera === 0)
    return abierta
      ? `Todavía no hay resultados. Los primeros se publican al llegar a ${cuantos(r.tamanioBloque * 2)}, para que nadie pueda deducir qué votó cada persona.`
      : `La consulta cerró con menos de ${cuantos(r.tamanioBloque)}. No publicamos el resultado porque con tan pocos se podría deducir qué votó alguien.`
  if (r.contados === 0) return `Todavía no se publicó ningún total. Hay ${cuantos(r.enEspera)} en espera.`
  const base = abierta
    ? `Incluye ${cuantos(r.contados)}. La consulta sigue abierta y puede haber más votos, que se publican por bloques.`
    : r.enEspera ? `Incluye ${cuantos(r.contados)}.` : `Participaron ${numero.format(r.contados)} personas. Se contaron todos los votos.`
  return r.enEspera ? `${base} ${espera}` : base
}
