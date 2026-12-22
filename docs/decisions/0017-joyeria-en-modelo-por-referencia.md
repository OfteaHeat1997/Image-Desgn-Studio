# ADR-0017 — Joyería en modelo: generar la persona ya llevando la pieza, con la foto real como referencia

- **Estado:** Aceptado
- **Fecha:** 2026-12-22
- **Decide:** Paula Salazar
- **Afecta a:** pipeline Joyería (pasos "En modelo" y "Foto de escala"), `/api/jewelry-tryon`

## Contexto

El paso "En modelo" corría en dos tiempos: `/api/model-create` generaba una modelo y `/api/jewelry-tryon` (Flux Kontext Pro) le "ponía" la joya a partir de un compuesto lado a lado `[modelo | joya]`. En producción, el 2026-12-22:

- una cadena curb gruesa de hombre salió en una mujer, como cadenita fina con dije;
- una pulsera de cadena dorada salió con grabados inventados, más un anillo y aretes.

La modelo base venía **con joyas propias** y Kontext conservaba las suyas. Dos rondas de prompts (persona según el público de la pieza, "sin joyas" en la ropa) no lo resolvieron. El problema es el diseño en dos tiempos, no la redacción.

## Decisión

Se genera la persona **ya llevando la pieza**, en una sola llamada, con un editor que recibe la foto real del producto como referencia: `fal-ai/nano-banana/edit` (Gemini 2.5 Flash Image). Si falla, se usa `fal-ai/bytedance/seedream/v4/edit`. Es `mode: 'referencia'` en `/api/jewelry-tryon`. El género de la persona lo decide Claude Vision (`publico` en la ficha o `/api/jewelry-prompts` modo `audience`).

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Seguir con model-create + Kontext y mejorar prompts | Probado dos veces el mismo día; la pieza seguía cambiando |
| Seedream 4.5 edit | Convirtió una cadena fina en una curb gruesa |
| Seedream 4 edit como principal | Más fiel en un dije, pero engrosó la malla de una pulsera. Queda de respaldo |
| Componer el recorte real sobre una persona (sin IA, como el packshot) | Una cadena o pulsera tiene que seguir el cuerpo (curvatura, oclusión): pegarla plana no es creíble |

## Consecuencias

**Positivas:** la pieza, el grosor y el género salen bien en las pruebas, y la persona no trae joyas propias. Es una llamada en vez de dos: ~15 s en vez de 40–90 s y $0.039 en vez de $0.10.

**Negativas / costo asumido:** sigue siendo un modelo generativo: puede suavizar un dije chico (visto en 1 de 5 casos). Por eso el chequeo de identidad, con `onModel`, sigue corriendo y marca en rojo los cambios. El modo `modelo` (Kontext) queda en la ruta como legado; ningún pipeline lo usa.

## Evidencia

`docs/providers.md` §3.10: tres piezas del catálogo con tres editores, más cuatro corridas por la ruta real (2026-12-22). Ahí se registran el defecto de las bandas blancas y su corrección.
