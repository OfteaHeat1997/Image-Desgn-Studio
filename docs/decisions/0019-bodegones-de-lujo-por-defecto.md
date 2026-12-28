# ADR-0019 — Bodegones de lujo como fondo automático de Estáticos

- **Estado:** Aceptado
- **Fecha:** 2026-12-28
- **Decide:** Paula Salazar
- **Afecta a:** pipeline Estáticos (`src/lib/pipelines/static-product.ts`, `src/app/pipelines/static-product/page.tsx`)
- **Reemplaza en parte a:** [ADR-0018](0018-escenas-de-la-guia-para-toda-belleza.md) — solo el punto "cada formato recibe una escena de la guía según el tono". Las 36 escenas de la guía y el encuadre de mesa siguen vigentes y se pueden elegir a mano.

## Contexto

Con ADR-0018 el producto ya quedaba apoyado y a escala, pero la dueña rechazó el resultado el mismo día: una mesa vacía con una pared detrás "no tiene nada de lujoso". Pidió igualar a las mejores tiendas y que la escena salga de las características del producto (aroma, ingredientes).

En las fotos de campaña de Jo Malone London (revisadas el 2026-12-28) el producto está dentro de un bodegón cerrado: madera oscura o piedra, libros antiguos, latón, una vela encendida, luz cálida lateral, y los ingredientes del aroma como utilería.

## Decisión

1. Se agregan siete bodegones (`STILL_LIFE_SCENES`, L01–L07), válidos para los seis tipos de producto. L01–L03 son neutros (nogal con libros y vela, mármol marfil con flores y cinta, mármol negro con oro). L04–L07 siguen el carácter del producto (floral, cítrico, amaderado, fresco marino).
2. El modo automático usa los tres neutros según el tono medido del envase (`STILL_LIFE_BY_TONE`). Envase oscuro → siempre mármol marfil.
3. Los bodegones de carácter solo se eligen a mano: el carácter no se puede leer de la foto.
4. En un bodegón el producto va centrado y más pequeño (`UNISTYLES_LAYOUTS.stillCatalog/stillHero/stillVertical`), porque la utilería ocupa los bordes.

## Alternativas consideradas

- **Seguir afinando el set vacío de ADR-0018.** Descartado: cuatro rondas de prompt arreglaron escala y apoyo, pero no el "lujo" (providers.md §3.11).
- **Detectar el carácter automáticamente** (buscar las notas del perfume en la página oficial). Aplazado: no está construido ni medido; por ahora lo elige la dueña.
- **Cambiar de generador** (uno más caro que Flux Schnell). No hizo falta para este salto; queda como comparación pendiente.

## Evidencia

Medido el 2026-12-28 en el servidor local, rama `dev`, con Flux Schnell ($0.003 por imagen) y el producto real compuesto con Sharp:

- Ronda 5 (prompts de prueba): 5 de 5 apoyados; en el 1:1 el frasco se veía demasiado grande junto a la vela.
- Ronda 6 (carácter): 4 de 4 apoyados (floral, cítrico, amaderado, fresco) en 4:5.
- Ronda 7 (recetas ya en el código, perfume Ainnara): 5 de 5 apoyados y a escala — automático claro (L01 1:1, L03 4:5, L01 9:16) y automático oscuro (L02 1:1, L02 9:16).

Imágenes en `docs/research/img/2026-12-28-beauty-scenes/` (`r5-*`, `r6-*`, `r7-*`). Tabla completa en [providers.md §3.12](../providers.md).

## Consecuencias

- Lo que sale en "Automático" cambia para los seis tipos. Las escenas P/B/F/S/D/M siguen en el selector.
- El prompt de un bodegón nombra objetos; por eso llevan "wide empty centre" y la utilería "at the far left/right edge". Los prompts llegan a ~479 caracteres (corrió 14 de 14).
- **Sin verificar:** si la dueña aprueba el resultado como "lujo"; los bodegones con crema, bloqueador, facial y maquillaje dentro de la app (solo perfume, una loción y un desodorante en pruebas); L04–L07 en 1:1 y 9:16; que la utilería no tape productos anchos.
- Vive en la rama `dev`; producción no cambió.
