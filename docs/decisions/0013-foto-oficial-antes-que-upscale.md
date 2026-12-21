# ADR-0013 — La foto oficial verificada es la fuente preferida, y ningún upscaler generativo toca la etiqueta

- **Estado:** Propuesto
- **Fecha:** 2026-12-21
- **Decide:** Paula (dueña del producto) + Claude
- **Afecta a:** Pipeline Estáticos (`src/app/pipelines/static-product/page.tsx`), nueva ruta `/api/product-image-search` (`src/lib/processing/product-image-search.ts`), módulo `/api/upscale`

## Contexto

Las fotos que llegan de la vendedora miden unos 200 px. En el perfume ésika Vibranza Addiction (2026-12-21), el resultado mostraba "6Biko" en vez de "ésika" y un parche oscuro detrás del nombre.

El compositor de Estáticos solo mueve píxeles ([ADR-0004](0004-segmentacion-sobre-generacion.md)), así que la etiqueta la redibujó un modelo generativo. En el camino del producto el único era **Clarity**. Entraba por dos lados:
- el paso opcional "Alta resolución + QC";
- la caída automática de Real-ESRGAN a Clarity cuando se queda sin capacidad.

Hay además un límite físico: ningún upscaler recupera letras que no están en los píxeles. Los fieles dejan la etiqueta borrosa; los generativos la inventan. El dossier Unistyles lo dice así: *"la resolución nativa de la foto es la palanca principal del detalle"*.

## Decisión

1. **Fuente preferida = foto oficial verificada.** Con el botón "Buscar" de cada producto:
   - Claude Opus 5.5 con `web_search`/`web_fetch` encuentra la ficha del producto exacto;
   - el código extrae las imágenes de la página (`og:image`, JSON-LD `Product.image`);
   - Claude Vision compara cada candidata con la foto original.

   Solo pasan las que muestran **la misma edición del envase**: mismo nombre, variante, frasco, tapa y estilo del logo, y una foto derecha sin textos encima. **La usuaria elige** cuál usar; nunca se reemplaza sola.
2. **Ningún upscaler generativo en el camino del producto de Estáticos.** El paso HD y "Alta resolución + QC" usan Real-ESRGAN con `noGenerativeFallback: true`: si falla, el paso se salta en vez de caer a Clarity.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Seguir con Clarity / SUPIR para "ganar nitidez" | Redibujan el texto (Vibranza: "6Biko"; SUPIR ya inventaba texto en 2026-09). Ver `providers.md` §7 |
| Reemplazar la foto automáticamente con la primera candidata | En la prueba real, la candidata de mejor resolución era **otra edición** del envase (logo rediseñado "ÉSIKA") y el primer verificador la aprobó. La decisión final la toma una persona |
| Buscar con `effort: low` para abaratar | 0 candidatas, frente a 3 con `medium` (medido) |
| SDK `@anthropic-ai/sdk` en vez de `fetch` | El proyecto llama a Claude con `fetch` en 10 sitios y no tiene el SDK instalado. Se mantiene un solo estilo; migrar todo es otra decisión |
| API de búsqueda de imágenes (Google, SerpAPI) | Es otra cuenta y otra clave más. Claude ya tiene búsqueda web y la verificación necesita a Claude Vision de todos modos |

## Consecuencias

**Positivas:**
- Fotos de 1000–1200 px de la marca en vez de 200 px: la etiqueta es real, no inventada.
- El paso "Alta resolución" cuesta $0.02 en vez de $0.05.

**Negativas / costo asumido:**
- Cada búsqueda cuesta $0.20–0.65 y tarda unos 50 s.
- Depende del crédito de Anthropic: en la prueba se agotó, y sin crédito también caen Vision y la verificación de identidad.
- Las fotos son de la marca: Unistyles revende esos productos, pero el permiso de uso de imágenes del fabricante lo confirma la tienda, no el código.
- Un fondo de la foto oficial distinto del blanco puro pasa igual por `bg-remove`.

## Evidencia

- 2026-12-21, Vibranza Addiction, búsqueda real:
  - `effort: medium` → 50 s, $0.64, 3 candidatas verificadas (1200×1200 belcorp CO y MX, 1000×1000 plazavea). La de plazavea es idéntica a la edición de la vendedora.
  - `effort: low` → 19 s, $0.20, 0 candidatas.
- **Pendiente para pasar a Aceptado:**
  - volver a correr la verificación con el prompt endurecido (no se pudo: la cuenta se quedó sin crédito) y comprobar que rechaza la edición con el logo rediseñado;
  - procesar el perfume con la foto oficial y comprobar que la etiqueta sale legible.
- Tests sin red: `src/__tests__/lib/product-image-search.test.ts` (extracción de imágenes del HTML, filtro anti-SSRF).
