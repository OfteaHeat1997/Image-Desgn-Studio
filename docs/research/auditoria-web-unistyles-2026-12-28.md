> **Tipo Diátaxis: Reference** — describe qué imágenes usa hoy la web de Unistyles, qué produce hoy UniStudio y qué falta entre los dos. No explica cómo construirlo.

# Auditoría de imágenes: web de Unistyles ↔ UniStudio

**Fecha de medición:** 2026-12-28
**Sitio medido:** `https://unistylescuracao.com` (producción) y su CMS público `cms.unistylescuracao.com` (Directus)
**Método:** navegador a 1440×810 (computador) y 375×812 (celular), lectura del tamaño real de cada archivo (`naturalWidth × naturalHeight`) y de la caja donde se muestra; consulta de las colecciones públicas de Directus; lectura del código de `unistyles-website-v2` en `origin/master` (commit `5db5eb9`).

**Motivo:** la dueña indicó el 2026-12-28 que la mayoría de las fotos de la web son de las marcas (Leonisa, Ésika, L'Bel, Cyzone, Yanbal) y que no debería usarlas en la página oficial. Hay que reemplazarlas por fotos propias hechas en UniStudio y publicarlas en Directus.

Etiquetas: **MEDIDO** = se midió en la fecha indicada. **SIN VERIFICAR** = está en el código o se deduce, pero no se probó.

---

## 1. Catálogo publicado (MEDIDO 2026-12-28, Directus `products`)

| Categoría | Productos | En stock | Con galería de vistas | Marcas |
|---|---|---|---|---|
| Fragancias | 133 | 105 | 0 | Ésika 44, Cyzone 37, Yanbal 34, L'Bel 18 |
| Bras | 33 | 32 | 16 | Leonisa |
| Cremas | 33 | 22 | 0 | Ésika, Yanbal, L'Bel, Cyzone |
| Desodorantes | 25 | 25 | 0 | Yanbal, Ésika |
| Panties | 20 | 20 | 0 | Leonisa |
| Shapewear | 15 | 15 | 0 | Leonisa |
| Accesorios | 14 | 14 | 0 | sin marca (propios) |
| Bloqueador | 10 | 8 | 2 | Yanbal, Ésika |
| Limpieza facial | 2 | 2 | 0 | Ésika, L'Bel |
| **Total** | **285** | **243** | **18** | |

- `docs/inventory.md` habla de 486 productos. La web publica 285. La diferencia no está explicada en ningún doc.
- Existe una marca duplicada `Yambal` (sin logo) junto a `Yanbal`, con 6 productos asignados.

### Origen de las fotos de producto

| Grupo | Productos | Qué foto usa hoy | Reemplazo |
|---|---|---|---|
| Lencería (bras, panties, shapewear) | 68 | Foto de catálogo de Leonisa con la modelo de Leonisa | Modelo propia + prenda real |
| Belleza (fragancias, cremas, bloqueador, desodorantes, limpieza) | 203 | Foto de producto de la marca | Foto propia del envase sobre fondo Unistyles |
| Accesorios | 14 | Foto propia, con el precio y el nombre escritos dentro de la imagen ("preis pa un XCG 25", "renchi orea") | Misma pieza, sin texto |

Los 5 logos de marca (600×600) también son material de las marcas. Si pueden usarse como revendedora es una decisión de la dueña; UniStudio no los genera.

---

## 2. Espacios de imagen de la web (MEDIDO 2026-12-28)

"Caja" es el tamaño en que se muestra a 1440 px de ancho. Todas las cajas recortan la foto para llenarse (`object-fit: cover`, centrado), salvo que se indique.

### 2.1 Página de inicio

| # | Espacio | Dónde se edita en Directus | Caja | Archivo actual | Problema medido |
|---|---|---|---|---|---|
| 1 | Carrusel principal, 3 slides | `homepage.hero_slides` (JSON) | 1432×810 en computador; ~375×690 en celular | 1200×1500, 2872×2909, 1537×2000 | Una sola imagen vertical para computador y celular. En computador el slide 1 corta la cara de la modelo; en celular se ve completa |
| 2 | Novedades (carrusel de productos) | foto principal de cada producto | de 240×340 a 340×480 (≈7:10) | de 301×370 a 1200×1200 | Fotos de 301 px ampliadas a 280×400 |
| 3 | Categorías, 9 tarjetas | `categories.image` | 315×420 (3:4) | de 316×682 a 2872×2909 | Cremas y Limpieza facial usan el mismo archivo. Bloqueador y Desodorantes quedan recortados dentro de la etiqueta. Accesorios muestra el texto del precio |
| 4 | Banner de marca destacada | `homepage.promo_banner.image` | 700×812 (≈6:7) | 1725×2000 | Foto de Leonisa |
| 5 | Logos de marcas, 5 | `brands.logo` | 144×82, sin recorte | 600×600 | — |
| 6 | Logo de la tienda | `business_settings.logo` | 50×50 (cabecera) y 66×48 (sobre el carrusel) | 1184×864 | En la cabecera se estira a un cuadrado (`object-fit: fill`): el archivo es 1,37:1 y la caja 1:1 |
| 7 | Imagen del menú desplegable | `homepage.promo_banner.menu_image` | SIN VERIFICAR | — | No se midió |

Datos del carrusel principal (código `HeroSlider.jsx`):

- Cada slide acepta: `type` (imagen o video), `image`, `poster`, `title`, `title_line_2`, `subtitle`, `button_text`, `button_link`, `alt`, orden.
- El título, el subtítulo y el botón los pinta la web **encima** de la foto, centrados, en blanco, sobre un degradado oscuro. No van dentro de la imagen.
- Acepta video (`.mp4`, `.webm`) con póster. Hoy no hay ningún video publicado.
- No tiene campo para una imagen distinta en celular ni para elegir el punto de enfoque.
- `hero_slides` se edita como texto JSON en Directus (`UNISTYLES-CMS-AUDIT-2026-12-28.md` del repo de la web lo marca como no verificado en producción).

### 2.2 Páginas de categoría y de marca

| Página | Cabecera actual | Imagen |
|---|---|---|
| `/bras`, `/panties`, `/shapewear` | Solo el título | Ninguna |
| `/perfume`, `/cremas`, `/bloqueador`, `/desodorantes`, `/limpieza-facial`, `/brand/:marca` | Franja de ~1440×205 con degradado oscuro, título y texto | Ninguna |
| `/accesorios` | Igual, en tono marrón | Ninguna |

La colección `categories` solo tiene el campo `image` (la tarjeta 3:4). No existe un campo para foto de cabecera.

### 2.3 Página de producto y tarjetas

| Espacio | Caja | Archivo actual (bras) |
|---|---|---|
| Foto principal | ~550 de ancho | 481×600 |
| Miniaturas de galería | 85×73 | 473×598 a 481×602 |
| Tarjeta en listado | ~280×400 | de 337 px a 1200 px de lado mayor |

- Vistas que la galería sabe mostrar: `front`, `back`, `angle`, `detail`, `fit`, `inside`. Cada una puede llevar color.
- En `/bras`, 7 de las 9 primeras fotos miden menos de 600 px; la menor, 337 px.
- En `/perfume`, la menor de las 9 primeras mide 600 px.
- En `/accesorios` los archivos miden ~2900 px (sin reducir) y varias tarjetas seguían en blanco 6 s después de abrir la página.

### 2.4 Otras páginas

| Página | Espacios | Estado |
|---|---|---|
| `/about` | `promo_banner.about_hero` (fondo de cabecera), `about_image`, `about_journey` | Fotos de Leonisa |
| `/contact`, `/faq`, `/shipping`, `/terms`, `/privacy` | Ninguno | `pages.featured_image` está vacío en las 4 páginas |

### 2.5 Identidad visual de la web (`services/frontend/src/config/theme.js`)

| Uso | Valor |
|---|---|
| Fondo de página | `#FAF8F5` (blanco cálido) |
| Fondo de sección | `#F3EDE6` (arena) |
| Texto | `#1A1A1A` (carbón) |
| Acento | `#C5A55A` (oro) |
| Acción | `#1B4D4F` (verde azulado), `#1F3347` (azul marino) |
| Títulos | Playfair Display |
| Texto | Inter |

Hay tres oros distintos en uso: la web `#C5A55A`, la interfaz de UniStudio `#D4B48A` y el módulo de infografía `#C5A47E`.

---

## 3. Qué produce hoy UniStudio

| Origen | Salidas | Formato |
|---|---|---|
| Pipeline Lencería | Prenda aislada, modelo IA, frontal, espalda, detalle, cuerpo completo, video 360° del producto, video de la modelo, video hero (apagado por defecto) | Fotos verticales; videos 1:1 y 9:16. Lateral: DESCARTADO 2026-12-22 (`providers.md`) |
| Pipeline Estáticos | Fondo blanco, fondo de catálogo, hero editorial, vertical | 1:1, 1:1, 4:5 (1080×1350), 9:16 |
| Pipeline Joyería | Packshot, escena de lujo, detalle macro, en modelo, foto de escala, video, kit de Instagram | 1:1; kit 1080×1350 y 1080×1920 |
| Módulo Extender imagen | Amplía el lienzo con IA | Incluye 16:9 y 21:9 |
| Módulo Generar fondo | Fondo nuevo detrás del producto | Incluye 16:9 |
| Módulo Infografía (`/api/infographic`) | Texto y flechas sobre la foto, sin IA | 1200×1500, estilo ficha de Leonisa |
| Módulo Video, pestaña Hero | Video para portada | 16:9 |

Almacenamiento: los resultados van a Vercel Blob y a la galería de UniStudio (ADR-0010).

---

## 4. Brechas entre la web y UniStudio

| # | Falta | Detalle | Lado |
|---|---|---|---|
| B1 | Publicar en Directus | No hay ninguna referencia a Directus en `unistudio/src` (búsqueda 2026-12-28). Cada resultado se descarga y se sube a mano | UniStudio |
| B2 | Formatos por espacio de la web | Ningún pipeline entrega carrusel horizontal (≈16:9), tarjeta de categoría 3:4 ni banner ≈6:7 | UniStudio |
| B3 | Imagen de carrusel para celular | La web usa un solo archivo para las dos pantallas y no permite elegir el encuadre | Web |
| B4 | Cabecera con foto en categorías y marcas | No existe el campo en `categories` ni el espacio en la plantilla | Web |
| B5 | Campaña semanal | No existe el concepto de "juego de 3 slides con texto y enlace" ni su rotación | UniStudio + web |
| B6 | Modelos propias fijas | SIN VERIFICAR si el paso "Crear Modelo IA" permite reutilizar la misma modelo entre productos y categorías distintas | UniStudio |
| B7 | Logo | El archivo publicado es una imagen de 1184×864 que se deforma en la cabecera. UniStudio no tiene herramienta de logo | Web + archivo |
| B8 | Volumen | 285 productos. SIN VERIFICAR si `/batch` puede correr un pipeline completo por producto | UniStudio |
| B9 | Un solo oro | Tres valores distintos (§2.5) | UniStudio |
| B10 | Leer las fotos actuales del CMS desde un servidor | `GET /assets/<id>` respondió 403 fuera del navegador (medido con `curl`, con y sin `Referer`); dentro de la web carga | Directus |

### Restricciones que condicionan la solución

- `CLAUDE.md` y ADR-0003 prohíben un cuarto pipeline. Las salidas para la web y la publicación en Directus tienen que ser un módulo compartido por los tres, o hace falta un ADR nuevo que reemplace al 0003.
- Publicar en Directus exige una credencial con permiso de escritura (subir archivos, editar `homepage`, `categories`, `products`). Hoy el acceso público es solo de lectura.
- El repo de la web tiene trabajo en curso de otras sesiones (ramas `codex/*` y `fix/*` del 2026-12-26 al 28, y cambios sin guardar en la copia local). Los cambios B3 y B4 hay que coordinarlos ahí.

---

## 5. Cuántas imágenes hacen falta

| Espacio | Cantidad | Ritmo |
|---|---|---|
| Carrusel principal | 3 slides × 2 tamaños | Semanal |
| Tarjetas de categoría | 9 | Una vez; revisar por temporada |
| Banner de marca destacada | 1 | Mensual |
| Página About | 3 | Una vez |
| Imagen del menú | 1 | Una vez |
| Cabeceras de categoría y marca (si se crea B4) | 9 + 5 | Una vez |
| Foto principal de producto | 285 | Una vez por producto |
| Galería de lencería (frontal, espalda, detalle) | 68 × 3 = 204 | Una vez por producto |

Costo de referencia por producto, de `providers.md`: lencería ~$0.15 solo fotos (verificado 2026-08-08 con el bra `011473`); estáticos $0.003 por fondo.
