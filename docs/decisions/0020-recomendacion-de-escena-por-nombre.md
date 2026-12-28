# ADR-0020 — La app recomienda una escena por producto y lo explica

- **Estado:** Aceptado
- **Fecha:** 2026-12-28
- **Decide:** Paula Salazar
- **Afecta a:** pipeline Estáticos (`src/lib/pipelines/static-product.ts`, `src/app/pipelines/static-product/page.tsx`)
- **Reemplaza en parte a:** [ADR-0019](0019-bodegones-de-lujo-por-defecto.md) — solo el punto "el carácter (floral, cítrico…) lo elige la dueña a mano". Los bodegones y el reparto neutro por tono siguen vigentes.

## Contexto

Con ADR-0019 había 13 tarjetas de escena por producto. La dueña señaló el 2026-12-28 que la tienda tiene muchos tipos de producto (perfumes de hombre y de mujer, cremas, joyas) y que quien usa la app no es técnica: "¿cómo sabemos cuál escoger?". Pidió que la recomendación cubra fondo, video y modelo, apoyada en lo que hacen los competidores.

Revisión del mismo día (13 tiendas y la web oficial de Yanbal, documento en el Drive del proyecto): las fichas oficiales nombran las notas del aroma; las tiendas de referencia muestran perfumes y cuidado personal sin modelo y usan videos cortos, sin sonido y en bucle.

## Decisión

1. `recommendShoot(nombre, tono)` propone una escena de carácter leyendo el nombre del archivo: floral → L04, cítrico o frutal → L05, fresco o marino → L07, amaderado o masculino → L06. Sin palabra reconocida, sigue el bodegón neutro por tono de ADR-0019.
2. Un envase oscuro nunca va a L06 (nogal oscuro): vuelve al neutro.
3. La pantalla muestra una tarjeta "Recomendación para este producto" con tres líneas (fondo y su motivo, video, modelo). Las 13 tarjetas quedan plegadas bajo "Elegir otra escena (opcional)"; la elección manual sigue mandando.
4. El prompt del video deja de decir "fragrance bottle" cuando el producto no es un perfume.

## Consecuencias

- La dueña no tiene que elegir nada para obtener una escena acorde al producto.
- La lista de palabras es una heurística sobre el nombre, no sobre el aroma real: un nombre sin palabra reconocida (p. ej. "Ainnara") cae en el neutro. SIN VERIFICAR contra las 146 fragancias del inventario.
- Las líneas de video y modelo son texto fijo basado en la revisión de tiendas; no cambian por producto todavía.
- No se midió ninguna imagen nueva con este cambio: usa escenas ya medidas en `docs/providers.md` §3.12.
