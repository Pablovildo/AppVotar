# @appvotar/cripto

Prueba técnica del voto secreto: cifra en el dispositivo, suma sin descifrar y abre solo totales con varios custodios.

**No usar con datos reales.** Ni este código ni `threshold-elgamal`, la biblioteca en la que se apoya, tienen auditoría externa.

## Cómo funciona

1. Cada custodio genera una parte de la clave (`generarAporte`). La clave privada completa nunca existe.
2. La consulta se congela con esa clave (`congelarConsulta`). Cualquier cambio posterior se detecta.
3. El celular cifra el voto y prueba que es válido (`cifrarVoto`).
4. Cada custodio verifica los votos, los suma por su cuenta y entrega su parte (`Custodio.abrir`).
5. Con suficientes partes se obtienen los totales (`combinarApertura`).

Construcción: ElGamal exponencial sobre ristretto255, pruebas CDS y Chaum-Pedersen, y generación de claves Pedersen/Feldman. Son técnicas conocidas; no hay algoritmos propios, pero sí composición propia, que es lo que hay que auditar.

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

## Mediciones

Boleta de 2 preguntas con 3 opciones cada una, un solo hilo, en el contenedor de desarrollo:

| Operación | Costo |
|---|---|
| Cifrar en Chromium | 20 ms; 143 ms con CPU frenada 6 veces |
| Verificar un voto en el servidor | 45 ms |
| Un custodio abre 50 votos | 2,2 s |
| Tamaño del voto | 3,2 KB |

Verificar un millón de votos lleva unas 13 horas de CPU, y 30 millones unos 16 días. Se puede repartir entre núcleos, pero cada custodio verifica por separado. Para escala nacional hay que evaluar una implementación nativa.

## Qué falta

- Envío cifrado y firmado de las partes de clave entre custodios.
- Guardar en disco el estado del custodio. Hoy vive en memoria: al reiniciar olvida qué abrió y pierde la protección contra restas.
- Comprobar que cada voto pertenece a una persona real, contra un registro público de votos.
- Desagregación por grupos.
- Revisar fugas por tiempo de cómputo: los números grandes de JavaScript no operan en tiempo constante.
- `threshold-elgamal` declara Node 24.14 o superior. Se probó con Node 22 y funciona, pero conviene usar 24.
