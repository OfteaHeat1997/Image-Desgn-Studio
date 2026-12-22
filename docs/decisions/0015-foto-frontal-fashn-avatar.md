# ADR-0015 — La Foto Frontal de lencería usa FASHN v1.6 sobre el avatar de cuerpo entero

- **Estado:** Reemplazado por ADR-0016
- **Fecha:** 2026-12-22
- **Decide:** Paula Salazar
- **Afecta a:** Pipeline Lencería, paso `tryon` (Foto Frontal); `/api/tryon/async`. Reemplaza el default de [ADR-0005](0005-uwear-tryon-lenceria.md) (Uwear) para este paso; Uwear sigue elegible a mano.

## Contexto

El 2026-12-22 Uwear dejó de procesar las generaciones de la cuenta: siete pedidos a `qwen-rapid-aio-v23` quedaron en `Queued`/`Created` sin `submitted_at`, aun después de recargar créditos (ver `providers.md` §3.9). El respaldo automático, SeedDream, redibuja la prenda: en el bra `011473` inventó una cremallera sobre el cierre de ganchos. Ese respaldo se quitó el mismo día. Sin Uwear, la Foto Frontal no entregaba nada.

## Decisión

"Recomendado" en la Foto Frontal corre **FASHN v1.6 maskless** (`fal-ai/fashn/tryon/v1.6`, `segmentation_free: true`) por `/api/tryon/async`, con la foto `full_body_front` del avatar de sistema de Uwear 21663 como modelo. Es el mismo motor de la Foto Espalda y la misma mujer.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Esperar a Uwear | Depende de un tercero sin fecha. Cada reintento cobra un crédito y suma a la cola |
| SeedDream (fal) | Redibuja la prenda: cremallera inventada en `011473` |
| FASHN sobre `upper_body_front` del avatar | `422 Failed to detect body pose in model image` (medido 2026-12-22) |
| FASHN sobre la modelo IA de "Crear Modelo IA" | Sin probar. El avatar da la misma mujer que la Foto Espalda |

## Consecuencias

**Positivas:** la Foto Frontal funciona sin Uwear, en ~25 s, con los píxeles reales de la prenda. Un solo motor para frente y espalda.

**Negativas / costo asumido:** FASHN no recibe la ficha de Claude Vision: conserva lo que se ve en la foto, no lo que solo está descrito. En prendas claras, los detalles del mismo color que la tela pueden perderse (el mismo límite que tenía Leffa). El avatar de cuerpo entero viene vestido con un short beige que queda en la foto. El paso "Crear Modelo IA" sigue corriendo ($0.055) aunque la Foto Frontal ya no lo use.

## Evidencia

2026-12-22, producción, `POST /api/tryon/async` con `engine: "fashn"`, avatar `full_body_front` y el bra negro `011473`: **24 s**, resultado con cierre de ganchos al frente, paneles de malla y brillo de satén correctos, sin cremallera. Con `upper_body_front`: `422 Failed to detect body pose`.
