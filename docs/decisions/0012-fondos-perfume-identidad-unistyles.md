# ADR-0012 — Los fondos de perfume siguen la identidad de Unistyles, con una escena y un layout por formato

- **Estado:** Propuesto
- **Fecha:** 2026-12-21
- **Decide:** Paula (dueña del producto) + Claude
- **Afecta a:** Pipeline Estáticos (`src/lib/pipelines/static-product.ts`, `src/app/pipelines/static-product/page.tsx`), módulo `bg-generate` (`src/lib/processing/bg-generate.ts`, `/api/bg-generate`)

## Contexto

Los fondos de perfume salían genéricos ("seda beige + pampas", "pastel coral"), decididos por la **marca del fabricante** (Esika, Yanbal, Cyzone…). El catálogo es de **la tienda** Unistyles, así que no transmitía la identidad de la tienda.

El dossier externo *"Dossier del pipeline estático de producto"* (Unistyles/UniStudio, recibido el 2026-12-21) describe además 3 síntomas que el código confirma:

1. **Outputs iguales:** el 1:1, el 4:5 y el 9:16 usaban el mismo prompt y el mismo seed, así que solo cambiaba el recorte.
2. **Producto flotando:** `generateBgFast` no recortaba el padding transparente del recorte. Ese padding hacía de "base", y la base real quedaba por encima del piso.
3. **Sin sombra** en los fondos de color: el producto parecía pegado encima.

## Decisión

Para perfumes, la escena la define **la tienda**, no el fabricante. Cada formato tiene su receta versionada, con su propio prompt y su propio layout:

| Formato | Receta | Layout (x, base y, máx. ancho × alto) |
|---|---|---|
| Blanco 1:1 | Sharp `#FFFFFF`, sin IA | 0.50, 0.87, 0.82 × 0.82, sin sombra |
| Catálogo 1:1 | `ivory-sweep.catalog.v1` (marfil mate) | 0.50, 0.82, 0.76 × 0.68, sombra suave |
| Hero 4:5 | `nocturne.hero.v1` (piedra negra + roce champán) | 0.64, 0.82, 0.46 × 0.58, sombra suave; x 0.08–0.40 libre para texto |
| Social 9:16 | `ivory-alcove.social.v1` (yeso marfil con nicho) | 0.47, 0.73, 0.63 × 0.42, sombra suave; arriba y abajo libres para la UI |

El compositor recibe un `layout` opcional:

1. Recorta el producto a su alfa visible, ignorando motas sueltas.
2. Escala de forma uniforme.
3. Centra la **huella de la base** (no la caja) y la apoya exactamente en `supportY`.
4. Dibuja una sombra de contacto y otra proyectada hacia la derecha con Sharp, coherentes con la luz clave arriba-izquierda de las recetas.

Sin `layout`, todo funciona como antes, así que las otras categorías y pipelines no cambian.

La paleta (`#0B0B0B` / `#C9A24D` / `#F5F1EA`) era **provisional**: venía del brief del dossier. **Actualizado 2026-12-21:** verificada contra el código de la web de Unistyles (`#1A1A1A` / `#C5A55A` / `#FAF8F5` / `#F3EDE6`, casi idéntica). Vive versionada en `UNISTYLES_BRAND_PROFILE`.

**Actualizado 2026-12-22 (sigue Propuesto).** La usuaria rechazó el resultado porque los tres formatos salían en marfil/beige: pidió los colores de la marca. Las recetas marfil/Nocturne/nicho se reemplazan por las seis escenas de perfume de la guía *"Branded product photography — AI Background Guide"* (P01–P06: travertino, noir gold, teal Caribbean Emerald, champagne, island light y galería). Cada formato usa una familia de color distinta, elegida por el tono del envase. El anclaje fijo `supportY` pasa a ser solo el respaldo: la base se apoya en el piso detectado en el fondo generado (`findSupportLine`). Detalle y mediciones: `docs/pipelines/static-product.md` § Identidad Unistyles.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Añadir adjetivos de marca ("luxury, gold") al prompt único | El dossier y el síntoma 1 lo descartan: no da escenas distintas por formato ni garantiza el anclaje. Lo geométrico se resuelve en código (ADR-0011), no en el prompt |
| Copiar literalmente los prompts del dossier ("Exclude … perfume bottle …") | Flux Schnell no soporta negativos: al nombrar "bottle" la dibuja (frascos fantasma, lección ya registrada en `static-product.ts`). Además no respeta códigos hex. Se reescribieron en positivo y con los tonos en palabras |
| Cambiar ya a FLUX.2 pro / GPT Image | Es la Fase 2 del plan (biblioteca de escenarios aprobados). Aquí no se cambia de proveedor |
| Usar un seed único para todos los perfumes | Se mantiene `brandSeed()`: da una variante estable por marca **dentro** de la misma receta Unistyles, sin romper la convención de seeds documentada |

## Consecuencias

**Positivas:**
- Los 3 formatos de color dejan de ser el mismo fondo recortado.
- El producto apoya en el piso con sombra.
- La escena es de la tienda.
- Mismo costo ($0.003 por fondo) y producto pixel-perfect: el compositor solo mueve y escala píxeles, nunca los regenera.

**Negativas / costo asumido:**
- La paleta es provisional.
- La sombra es geométrica (elipses), no una proyección de la silueta.
- En 9:16 el producto queda más chico (≤ 42 % del alto) para respetar las zonas de UI.
- Un frasco muy oscuro sobre Nocturne perdía contraste. **Actualizado 2026-12-21:** se mide el tono del recorte sin IA (`classifyProductTone`); el envase oscuro pasa el hero a piedra marfil y el claro pasa el catálogo a pizarra. Los umbrales (0.25 / 0.75 / 55 %) están SIN VERIFICAR con fotos reales.
- Los fondos de perfume del catálogo existente cambian al regenerarse.

## Evidencia

- 2026-12-21: el test `src/__tests__/lib/bg-layout.test.ts` (4 tests) verifica con un producto sintético con 300 px de padding transparente:
  - la base cae exactamente en `supportY` (870/1000);
  - la escala es uniforme (820 px de alto);
  - el blanco es `#FFFFFF` exacto fuera del producto;
  - los píxeles del producto no cambian;
  - la sombra oscurece el piso junto a la base.
- **Pendiente para pasar a Aceptado:** correr el pipeline con perfumes reales y revisar que las 3 escenas de Flux Schnell salgan vacías (sin frascos fantasma), en la paleta, y que la sombra se vea creíble. Registrar el resultado en `docs/providers.md` §3.
