import type { Dimension } from '@appvotar/cripto'
import { useState } from 'react'
import type { Grupos } from './api.ts'
import { cuantos, numero, porcentaje } from './Resultados.tsx'
import { DIMENSION, enumerar } from './textos.ts'

/** Una tabla por vez. Agrupa por opción, para comparar los grupos de un vistazo. */
export function PorGrupo({ g }: { g: Grupos }) {
  const [elegida, setElegida] = useState<Dimension>()
  const t = g.tablas?.find((x) => x.dimension === elegida) ?? g.tablas?.[0]
  return (
    <section>
      <h2>Resultados por grupo</h2>
      {!g.tablas && <p>Los custodios están revisando las tablas por {enumerar(g.dimensiones)}. Se publican todas juntas.</p>}
      {t && <>
        <div className="campo">
          <label htmlFor="dimension">Ver por</label>
          <select id="dimension" value={t.dimension} onChange={(e) => setElegida(e.target.value as Dimension)}>
            {g.tablas!.map((x) => <option key={x.dimension} value={x.dimension}>{DIMENSION[x.dimension]}</option>)}
          </select>
        </div>
        <p className="ayuda">Cada porcentaje es sobre los votos de ese grupo. {t.grupos.map((x) => `${x.nombre}: ${numero.format(x.cantidad)}`).join('. ')}.</p>
        {t.preguntas.map((p) => (
          <div key={p.id} className="panel">
            <h3>{p.texto}</h3>
            {p.oculta && <p className="aviso">No mostramos esta tabla: en algún grupo todas las personas votaron lo mismo, y publicarla revelaría su voto.</p>}
            {p.opciones.map((o) => (
              <div key={o.nombre} className="comparar">
                <h4>{o.nombre}</h4>
                <ul className="barras">
                  {t.grupos.map((x, i) => (
                    <li key={x.nombre}>
                      <span className="barra-nombre">{x.nombre}</span>
                      <span className="barra-valor"><strong>{porcentaje.format(o.votos[i]! / x.cantidad)}</strong> · {cuantos(o.votos[i]!)}</span>
                      <span className="barra" aria-hidden="true"><span style={{ width: `${(o.votos[i]! / x.cantidad) * 100}%` }} /></span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </>}
      {g.omitidas.length > 0 && <p className="ayuda">Sin tabla por {enumerar(g.omitidas)}: no se publica si permite deducir qué votó alguien, si son demasiados votos para revisarla o si los custodios no la abrieron a tiempo. Los grupos deben tener {numero.format(g.minimo)} personas o más.</p>}
    </section>
  )
}
