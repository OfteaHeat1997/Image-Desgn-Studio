# ADR-0018 — Las escenas de la guía de Unistyles para toda la belleza, con encuadre de mesa

- **Estado:** Aceptado
- **Fecha:** 2026-12-28
- **Decide:** Paula Salazar
- **Afecta a:** pipeline Estáticos (`src/lib/pipelines/static-product.ts`, `src/app/pipelines/static-product/page.tsx`)
- **Extiende:** [ADR-0012](0012-fondos-perfume-identidad-unistyles.md) (fondos de perfume con identidad Unistyles)

## Contexto

Desde ADR-0012 solo los perfumes usaban escenas de la tienda. Cremas, bloqueador, desodorante, facial y maquillaje seguían con fondos decididos por la marca del fabricante (mármol blanco, playa desenfocada, gris frío, negro mate), así que el catálogo no se veía como una sola tienda. La guía *"Branded product photography — AI Background Guide"* (2026-12) ya define seis escenas por categoría.

Al probar el 2026-12-28 apareció un segundo problema, también en perfumes: el texto "front-view luxury studio" y "floor" hacía que Flux Schnell dibujara un cuarto entero, con el producto gigante o apoyado en el piso. La dueña lo rechazó en vivo: no se ve de lujo ni auténtico.

## Decisión

1. Las seis categorías usan las escenas de la guía (36 en total): la tienda decide el fondo; la marca del fabricante solo fija el seed. Cada formato (1:1, 4:5, 9:16) recibe una escena distinta según el tono medido del envase.
2. Todas las escenas comparten un encuadre: mesa en primer plano a la altura del ojo, con la superficie hasta el borde inferior de la foto.

## Alternativas consideradas

- **Mantener fondos por marca del fabricante.** Descartado: es lo que rompía la coherencia del catálogo.
- **Seguir con "studio"/"floor" y corregir solo la escala del producto en el composite.** Descartado: el fondo seguía siendo un cuarto, que es lo que se lee como poco lujoso.

## Consecuencias

- Medido el 2026-12-28 (providers.md §3.11): 4 de 5 imágenes de la última ronda quedan apoyadas y a escala. P03 en vertical sigue fallando y queda abierto.
- Solo 7 de las 36 escenas se probaron con producto real. Las demás están sin verificar.
- Si "lujo" sigue sin lograrse con Flux Schnell, el siguiente paso es medir otro generador, no más rondas de prompt.
