# Architecture Decision Records (ADR)

> **Tipo Diátaxis:** *Explanation* — explica **por qué** el sistema es como es. No enseña a usarlo (eso es `docs/tutorials/`) ni describe cómo funciona (eso es `docs/reference/`).

Un **ADR** es un registro corto e inmutable de una decisión técnica importante: el contexto en que se tomó, la decisión, las alternativas descartadas y las consecuencias. El formato es [MADR](https://adr.github.io/madr/) (*Markdown Any Decision Record*).

## Por qué existen en este proyecto

UniStudio depende de **8 proveedores de IA externos** cuyo comportamiento no se puede deducir leyendo el código. Un `fetch` a `fal-ai/leffa/virtual-tryon` no dice que Leffa es *estructuralmente incapaz* de hacer una vista trasera, ni que eso ya se probó y costó tres sesiones descubrirlo.

Sin ADRs, esa información sobrevive solo en la memoria de quien la vivió. Con ADRs, la regla se vuelve:

> Un proveedor descartado **sin** explicación escrita se vuelve a probar dentro de tres meses.
> Un proveedor descartado **con** la razón medida, no.

## Ciclo de vida de un ADR

| Estado | Significa |
|---|---|
| `Propuesto` | Escrito, aún no aplicado en código |
| `Aceptado` | Vigente. El código lo refleja hoy |
| `Reemplazado por ADR-XXXX` | Ya no vale. **No se borra** — el historial es el valor |
| `Descartado` | Se evaluó y se decidió no hacerlo |

**Un ADR aceptado nunca se edita ni se borra.** Si la decisión cambia, se escribe uno nuevo que lo reemplaza. Eso es lo que convierte la carpeta en una línea de tiempo de razonamiento y no en un documento más que se pudre.

## Índice

| ADR | Decisión | Estado | Fecha |
|---|---|---|---|
| [0001](0001-monolito-modular.md) | Monolito modular en Next.js App Router, no microservicios | Aceptado | 2026-04-12 |
| [0002](0002-base-de-datos-opcional.md) | PostgreSQL es opcional: la app funciona sin base de datos | Aceptado | 2026-04-12 |
| [0003](0003-tres-pipelines-canonicos.md) | Exactamente tres pipelines, prohibido crear un cuarto | Aceptado | 2026-04-20 |
| [0004](0004-segmentacion-sobre-generacion.md) | Segmentación por encima de generación para preservar el producto | Aceptado | 2026-06-13 |
| [0005](0005-uwear-tryon-lenceria.md) | Uwear.ai como motor de try-on por defecto en lencería | Aceptado | 2026-08-08 |
| [0006](0006-leffa-descartado-vista-trasera.md) | Leffa descartado para la vista trasera | Aceptado | 2026-08-09 |
| [0007](0007-birefnet-aislar-joyeria.md) | BiRefNet para aislar joyería | Aceptado | 2026-08-09 |
| [0008](0008-photoroom-virtual-model-descartado.md) | Photoroom Virtual Model descartado | Descartado | 2026-08-08 |
| [0009](0009-claude-vision-anclaje-fidelidad.md) | Claude Vision como anclaje de fidelidad en todo proveedor con texto | Aceptado | 2026-08-08 |
| [0010](0010-vercel-blob-almacenamiento.md) | Vercel Blob como almacenamiento durable; prohibido base64 en la DB | Aceptado | 2026-08-09 |
| [0011](0011-determinista-antes-que-ia.md) | Sharp y ffmpeg antes que IA cuando el resultado es determinista | Aceptado | 2026-08-10 |
| [0012](0012-fondos-perfume-identidad-unistyles.md) | Fondos de perfume con identidad Unistyles: una escena y un layout por formato | Propuesto | 2026-12-21 |
| [0013](0013-foto-oficial-antes-que-upscale.md) | Foto oficial verificada como fuente; ningún upscaler generativo toca la etiqueta | Propuesto | 2026-12-21 |
| [0014](0014-leffa-retirado-lateral-fashn.md) | La Foto Lateral usa FASHN v1.6 porque fal.ai retiró Leffa — FASHN no detecta el cuerpo de perfil; paso apagado | Descartado | 2026-12-21 |
| [0015](0015-foto-frontal-fashn-avatar.md) | La Foto Frontal de lencería usa FASHN v1.6 sobre el avatar de cuerpo entero | Reemplazado por ADR-0016 | 2026-12-22 |
| [0016](0016-uwear-por-cola-foto-frontal.md) | La Foto Frontal vuelve a Uwear, esperando desde el navegador | Aceptado | 2026-12-22 |
| [0017](0017-joyeria-en-modelo-por-referencia.md) | Joyería en modelo: generar la persona ya llevando la pieza, con la foto real como referencia | Aceptado | 2026-12-22 |
| [0018](0018-escenas-de-la-guia-para-toda-belleza.md) | Las escenas de la guía de Unistyles para toda la belleza, con encuadre de mesa | Aceptado | 2026-12-28 |
| [0019](0019-bodegones-de-lujo-por-defecto.md) | Bodegones de lujo como fondo automático de Estáticos (reemplaza en parte a 0018) | Aceptado | 2026-12-28 |
| [0020](0020-recomendacion-de-escena-por-nombre.md) | La app recomienda una escena por producto y lo explica (reemplaza en parte a 0019) | Aceptado | 2026-12-28 |

## Cómo escribir uno nuevo

1. Copia [`_template.md`](_template.md).
2. Numéralo con el siguiente correlativo. **Los números no se reciclan.**
3. Escríbelo **en el mismo commit** que el cambio de código que lo implementa.
4. Agrega la fila a este índice.

Regla mínima de calidad: si la sección **Evidencia** está vacía, no es un ADR — es una opinión. Un ADR de proveedor sin fecha y resultado medido no se acepta.
