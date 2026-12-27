# @appvotar/cripto

Prueba técnica del voto secreto: cifra en el dispositivo, suma sin descifrar y abre solo totales con varios custodios.

**No usar con datos reales.** Ni este código ni `threshold-elgamal`, la biblioteca en la que se apoya, tienen auditoría externa.

## Cómo funciona

1. Cada custodio genera una parte de la clave (`generarAporte`). La clave privada completa nunca existe.
2. La consulta se congela con esa clave (`congelarConsulta`). Cualquier cambio posterior se detecta.
3. El celular cifra el voto, prueba que es válido (`cifrarVoto`) y lo firma con una clave de un solo uso que habilitó identidad (`firmarVoto`).
4. Cada custodio verifica los votos y sus habilitaciones, y firma el conjunto exacto que aceptó (`Custodio.avalar`).
5. Cada custodio comprueba las firmas de los demás sobre ese mismo conjunto y recién entonces entrega su parte (`Custodio.abrir`).
6. Con suficientes partes se obtienen los totales (`combinarApertura`).
7. Al cierre, identidad firma el registro de personas habilitadas. Cada custodio comprueba que los votos que aceptó estén ahí (`verificarRegistro`, `exigirRegistrados`).

Construcción: ElGamal exponencial sobre ristretto255, pruebas CDS y Chaum-Pedersen, generación de claves Pedersen/Feldman y firmas Ed25519. Son técnicas conocidas; no hay algoritmos propios, pero sí composición propia, que es lo que hay que auditar.

## Comandos

```bash
npm install
```

```bash
npm test
```

```bash
npm run medir -w packages/cripto
```

## Dos verificadores

Hay dos programas que verifican los votos y siempre tienen que decir lo mismo:

- **El de referencia,** en TypeScript, sobre `threshold-elgamal`. Se usa en el navegador y cuando el otro falla.
- **El rápido,** en Rust sobre `curve25519-dalek`, compilado a WebAssembly (`nativo/`). Lo usan el servidor y los custodios, repartido entre los núcleos. Solo recibe datos públicos: las claves nunca pasan por él.

El formato del voto y las pruebas no cambian, así que los dos leen los mismos votos. `test/rapido.test.ts` los compara con votos válidos, con cada campo alterado, con casos límite y con votantes que arman pruebas falsas.

El binario está en el repositorio con su huella. Con Rust instalado, este comando lo compila de nuevo y tiene que dar la misma:

```bash
packages/cripto/nativo/compilar.sh
```

Si servidor y custodios usan el mismo programa, un error en él afecta a todos. Por eso conviene que al menos un custodio use el de referencia, con la variable `VERIFICADOR=referencia`. Tarda unos 3 segundos por bloque de 50.

Al cifrar, `src/probar.ts` arma las mismas pruebas que la biblioteca, con tablas ya calculadas de los dos puntos fijos. **Es código propio que maneja secretos: tiene que entrar en la auditoría.**

## Mediciones

Boleta de 2 preguntas con 3 opciones cada una, en el contenedor de desarrollo, con 4 núcleos:

| Operación | Referencia | Ahora |
|---|---|---|
| Cifrar en Chromium | 20 ms | 8 ms |
| Cifrar en Chromium, CPU frenada 6 veces | 140 ms | 54 ms |
| Verificar un voto suelto | 53 ms | 4 ms |
| Verificar en tanda | 19 votos por segundo | 900 a 1.200 votos por segundo |
| Un custodio abre 50 votos | 2,9 s | 0,1 s |
| Combinar la apertura de 50 votos | 3,1 s | 0,1 s |
| Tamaño del voto | 3,2 KB | 3,2 KB |

A 1.000 votos por segundo, verificar un millón lleva unos 17 minutos y 30 millones unas 8 horas, en un solo equipo de 4 núcleos. Es una cuenta, no una prueba: a esa escala faltan medir la base de datos y la red.

## Qué falta

- Comprobar que cada persona habilitada exista. El registro dice cuántas son, y alguien tiene que compararlo con las validaciones reales.
- Revisar la generación de claves a la luz de [este trabajo de 2024](https://eprint.iacr.org/2024/915), que advierte sobre una referencia insegura muy usada en votaciones.
- Revisar fugas por tiempo de cómputo: los números grandes de JavaScript no operan en tiempo constante.
- `threshold-elgamal` declara Node 24.14 o superior. Se probó con Node 22 y funciona, pero conviene usar 24.
