# ADR-0014 — La Foto Lateral de lencería usa FASHN v1.6 porque fal.ai retiró Leffa

- **Estado:** Descartado (2026-12-22): FASHN no sirve para el perfil; la Foto Lateral queda apagada por defecto
- **Fecha:** 2026-12-21
- **Decide:** Paula Salazar
- **Afecta a:** Pipeline Lencería, paso `photoSide` (Foto Lateral) y selector de proveedor de la Foto Frontal; `/api/tryon/async`, `/api/tryon`

## Contexto

La Foto Lateral corría Leffa (`fal-ai/leffa/virtual-tryon`) sobre el perfil real del avatar de Uwear: deformaba la prenda real sobre una persona que ya está de perfil. Leffa también aparecía como opción manual en el selector de la Foto Frontal.

El 2026-12-21 la Foto Lateral fallaba siempre con `fal.ai API returned 404: {"detail":"Application \"leffa\" not found"}`. **fal.ai retiró el endpoint**: no es una falla nuestra ni algo que se pueda configurar.

Este ADR no contradice [ADR-0006](0006-leffa-descartado-vista-trasera.md): ese descartó Leffa para la espalda por una razón estructural. Este cubre la vista lateral, donde Leffa sí funcionaba, y deja de usarlo porque ya no existe.

## Decisión

La Foto Lateral (modo Automático) usa **FASHN v1.6 maskless** (`fal-ai/fashn/tryon/v1.6`, `segmentation_free: true`), el mismo motor y el mismo camino de `/api/tryon/async` que ya usa la Foto Espalda, sobre el perfil real del avatar (`full_body_side`). Leffa sale del selector de la Foto Frontal. Un job guardado que todavía pida `leffa` recibe un error que explica qué elegir.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Desactivar la Foto Lateral | Pierde una foto de catálogo que responde "¿cómo se ve de lado?". Queda como plan B si FASHN no da la vista |
| `google/virtual-try-on`, `bria/fibo-edit-1.5/virtual-try-on` (catálogo de fal, activos) | Sin probar en lencería. Abrir un proveedor nuevo cuesta pruebas pagadas; FASHN ya está integrado y verificado en la espalda |
| Uwear con prompt de perfil | Medido dos veces antes: devuelve una foto de frente. Un try-on generativo no rota a la persona |
| Kolors (`fal-ai/kling/v1-5/kolors-virtual-try-on`) | Figura `deprecated` en el catálogo de fal y re-dibuja la prenda |

## Consecuencias

**Positivas:** el paso deja de fallar. Un solo motor (FASHN) para las dos vistas que parten del avatar (espalda y perfil), con el ajuste de la prenda a su bounding box que ya resolvió la mancha blanca de la espalda (2026-11-11). FASHN tarda ~15 s contra los ~2-4 min de Leffa.

**Negativas / costo asumido:** en una prueba anterior de FASHN en perfil (sin fecha registrada, citada en el código) el resultado salía a veces **de frente y con otra mujer**. Esa prueba fue antes del ajuste de la prenda a su bounding box, así que puede no repetirse, pero no está medido. Costo: $0.075 contra $0.04 de Leffa.

## Evidencia

- 2026-12-21: `GET https://api.fal.ai/v1/models?endpoint_id=fal-ai/leffa/virtual-tryon` → `{"error":{"type":"not_found","message":"Endpoint(s) not found"}}`. La búsqueda de try-on en el catálogo devuelve `fal-ai/fashn/tryon/v1.6` activo.
- Error real del pipeline, mismo día: `fal.ai API returned 404: {"detail":"Application \"leffa\" not found"}`.
- 2026-12-22, primera corrida real (bra negro `011473`): FASHN rechaza el perfil del avatar con `422 person_image: Failed to detect body pose in model image`. **FASHN no sirve para la vista lateral.**

## Resultado

Se aplica la alternativa "Desactivar la Foto Lateral": el paso queda `enabled: false` por defecto. Si la usuaria lo activa a mano, falla con el error de FASHN. Reabrir solo con un motor nuevo probado en perfil (`google/virtual-try-on`, `bria/fibo-edit-1.5/virtual-try-on`, sin probar).
