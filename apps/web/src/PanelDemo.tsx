import { useEffect, useState } from 'react'
import { api, type HizoCustodio, type Panel } from './api.ts'
import { Boton, Error_, Pantalla, useAccion } from './ui.tsx'

const ESTADO: Record<string, string> = {
  claves: 'Esperando claves', programada: 'Programada', abierta: 'Abierta', cerrando: 'Cerrando', cerrada: 'Cerrada', cancelada: 'Cancelada',
}

const contar = (quien: string, r: HizoCustodio) => {
  switch (r.hizo) {
    case 'firmo-bloques': return `${quien} revisó y firmó ${r.cuantos === 1 ? '1 bloque' : `${r.cuantos} bloques`}.`
    case 'abrio-bloque': return `${quien} abrió su parte del bloque ${r.bloque}. ${r.publicado ? 'El bloque quedó abierto.' : 'Falta otro custodio.'}`
    case 'firmo-tablas': return `${quien} revisó y firmó las tablas.`
    case 'abrio-tablas': return `${quien} abrió las tablas. ${r.publicado ? 'Ya son públicas.' : 'Falta otro custodio.'}`
  }
}

/** Solo existe en la demo: permite que una persona haga de votantes y custodios. */
export function PanelDemo({ volver, verResultados }: { volver: () => void; verResultados: (id: string) => void }) {
  const [consultas, setConsultas] = useState<{ id: string; titulo: string }[]>([])
  const [p, setP] = useState<Panel>()
  const [aviso, setAviso] = useState('')
  const { ocupado, error, ejecutar } = useAccion()
  const cargar = async (id?: string) => {
    const lista = await api.paneles()
    setConsultas(lista)
    const elegida = id ?? lista[0]?.id
    setP(elegida ? await api.panel(elegida) : undefined)
  }
  const hacer = (f: () => Promise<string>, id = p?.id) => ejecutar(async () => {
    setAviso('')
    try {
      setAviso(await f())
    } finally {
      await cargar(id)
    }
  })
  useEffect(() => void ejecutar(() => cargar()), [])
  const accion = (texto: string, f: () => Promise<string>) => (
    <button type="button" className="secundario" aria-disabled={ocupado} onClick={() => hacer(f)}>{texto}</button>
  )

  return (
    <Pantalla titulo="Panel de la demo" volver={volver}>
      <p>Acá hacés el papel de los demás. En la aplicación real este panel no existe.</p>
      {p && <>
        <div className="campo">
          <label htmlFor="consulta">Consulta</label>
          <select id="consulta" value={p.id} disabled={ocupado} onChange={(e) => {
            const { value } = e.target
            setAviso('')
            void ejecutar(() => cargar(value))
          }}>
            {consultas.map((c) => <option key={c.id} value={c.id}>{c.titulo}</option>)}
          </select>
        </div>
        <dl className="datos">
          <div><dt>Estado</dt><dd>{ESTADO[p.fase]}</dd></div>
          <div><dt>Votos</dt><dd>{p.votos}</dd></div>
          <div><dt>Sin bloque</dt><dd>{p.sueltos}</dd></div>
        </dl>
      </>}
      <div role="status">{ocupado ? <p className="aviso">Trabajando. Puede tardar unos segundos…</p> : aviso && <p className="bien">{aviso}</p>}</div>
      <Error_>{error}</Error_>
      {p?.fase === 'claves' && <section>
        <h2>Generar las claves</h2>
        <p>Los custodios que no se sumaron con su propia herramienta generan su clave acá. Después hay que publicar la consulta desde la administración.</p>
        <ul>{p.custodios.map((c) => <li key={c.numero}>{c.nombre}: {c.confirmo ? 'listo' : 'pendiente'}</li>)}</ul>
        {accion('Hacer de los custodios', () => api.panelClaves(p.id).then(() => 'Los custodios simulados hicieron su parte.'))}
      </section>}
      {p?.fase === 'abierta' && <section>
        <h2>Sumar votantes</h2>
        <p>Los inventa con edad, sexo y domicilio. Con {p.tamanioBloque * 2} votos se arma el primer bloque de {p.tamanioBloque}. Siempre queda uno retenido hasta el cierre.</p>
        <div className="botones">
          {accion('Agregar 1 voto', () => api.panelVotos(p.id, 1).then(() => 'Se agregó 1 voto ficticio.'))}
          {accion('Agregar 50 votos', () => api.panelVotos(p.id, 50).then(() => 'Se agregaron 50 votos ficticios.'))}
        </div>
      </section>}
      {p && (p.fase === 'abierta' || p.fase === 'cerrada') && <section>
        <h2>Hacer de custodio</h2>
        <p>Primero {p.avales} de {p.custodios.length} firman que vieron los mismos votos. Después, con {p.umbral} se abre el total.</p>
        <ul className="custodios">
          {p.custodios.map((c) => {
            const queHace = c.firmar ? `Firmar bloques (${c.firmar})` : c.abrir ? `Abrir un bloque (${c.abrir})`
              : c.tablas === 'firmar' ? 'Firmar las tablas por grupo' : c.tablas === 'abrir' ? 'Abrir las tablas por grupo' : ''
            return (
              <li key={c.numero}>
                <span>{c.nombre}</span>
                {!c.simulado ? <span className="ayuda">Usa su propia herramienta</span>
                  : queHace ? accion(queHace, async () => contar(c.nombre, await api.panelCustodio(p.id, c.numero)))
                    : <span className="ayuda">Nada pendiente</span>}
              </li>
            )
          })}
        </ul>
      </section>}
      {p?.fase === 'abierta' && <section>
        <h2>Cerrar la consulta</h2>
        <p>Es un atajo de la demo: una consulta real solo cierra en su fecha. El último bloque absorbe a los votos sueltos.</p>
        {accion('Cerrar la consulta', () => api.panelCerrar(p.id).then(() => 'La consulta cerró.'))}
      </section>}
      {(p || !error) && p?.estado !== 'claves' && p?.fase !== 'abierta' && !ocupado && <section>
        <h2>Empezar otra</h2>
        <p>Crea una consulta de ejemplo ya publicada. Para armar la tuya, usá la administración.</p>
        <button type="button" className="secundario" onClick={() => hacer(async () => {
          await api.panelNueva()
          await cargar()
          return 'Se creó una nueva ronda. Elegila en la lista de arriba.'
        })}>Crear una nueva ronda</button>
      </section>}
      {p && ['abierta', 'cerrando', 'cerrada', 'cancelada'].includes(p.fase) && <Boton onClick={() => verResultados(p.id)}>Ver resultados</Boton>}
    </Pantalla>
  )
}
