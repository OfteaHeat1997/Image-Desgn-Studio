// =============================================================================
// web-banner.ts — Copia i18n del CUERPO de la página Banner para tu web
// =============================================================================
//   const { locale } = useI18n();
//   const b = locale === 'en' ? WEB_BANNER_BODY_EN : WEB_BANNER_BODY_ES;
// =============================================================================

export interface WebBannerBodyCopy {
  home: string;
  crumb: string;

  step1: string;
  dropLabel: string;
  dropHint: string;
  changePhoto: string;

  step2: string;
  fillExtend: string;
  fillExtendHint: string;
  fillCrop: string;
  fillCropHint: string;
  build: string;
  building: string;
  uploading: string;

  step3: string;
  previewNote: string;
  desktop: string;
  mobile: string;
  titleLine1: string;
  titleLine2: string;
  subtitle: string;
  button: string;
  textNote: string;

  warnEdge: string;
  warnUpscaled: (w: number, h: number) => string;
  alreadyWide: string;

  download: string;
  saveGallery: string;
  savedGallery: string;
  fileInfo: (w: number, h: number, kb: number) => string;
  nextStep: string;

  errorUpload: string;
  errorBuild: string;
}

export const WEB_BANNER_BODY_ES: WebBannerBodyCopy = {
  home: 'Inicio',
  crumb: 'Banner para tu web',

  step1: '1. Elige la foto',
  dropLabel: 'Arrastra la foto aquí o haz clic para elegirla',
  dropHint: 'La foto terminada de un pipeline. PNG, JPG o WebP.',
  changePhoto: 'Cambiar foto',

  step2: '2. Cómo llenar el ancho',
  fillExtend: 'Continuar el fondo',
  fillExtendHint: 'Deja la foto entera y alarga el fondo a los lados. Para fotos de estudio con fondo liso.',
  fillCrop: 'Recortar',
  fillCropHint: 'Corta arriba y abajo hasta llenar. Para fotos con escena.',
  build: 'Crear banner',
  building: 'Creando…',
  uploading: 'Subiendo foto…',

  step3: '3. Así se verá en tu web',
  previewNote: 'Tu web pone el título y el botón encima de la foto. Escríbelos aquí para ver si se leen bien.',
  desktop: 'Computador',
  mobile: 'Celular',
  titleLine1: 'Título',
  titleLine2: 'Título, segunda línea',
  subtitle: 'Subtítulo',
  button: 'Texto del botón',
  textNote: 'Estos textos no quedan dentro de la imagen: se escriben en el panel de tu web.',

  warnEdge:
    'El borde de esta foto no es un fondo liso, así que la continuación se puede notar. Revisa los lados o usa "Recortar".',
  warnUpscaled: (w, h) =>
    `La foto mide ${w}×${h} px y hubo que ampliarla. En pantalla grande se verá menos nítida.`,
  alreadyWide: 'La foto ya es horizontal: se recortó para llenar el espacio.',

  download: 'Descargar JPG',
  saveGallery: 'Guardar en galería',
  savedGallery: 'Guardado en tu galería',
  fileInfo: (w, h, kb) => `${w}×${h} px · ${kb} KB`,
  nextStep: 'Sube este archivo en el panel de tu web, en la portada, como imagen de un slide.',

  errorUpload: 'No se pudo subir la foto.',
  errorBuild: 'No se pudo crear el banner.',
};

export const WEB_BANNER_BODY_EN: WebBannerBodyCopy = {
  home: 'Home',
  crumb: 'Banner for your site',

  step1: '1. Pick the photo',
  dropLabel: 'Drag the photo here, or click to choose it',
  dropHint: 'The finished photo from a pipeline. PNG, JPG or WebP.',
  changePhoto: 'Change photo',

  step2: '2. How to fill the width',
  fillExtend: 'Continue the backdrop',
  fillExtendHint: 'Keeps the whole photo and extends the backdrop sideways. For studio photos with a plain backdrop.',
  fillCrop: 'Crop',
  fillCropHint: 'Cuts top and bottom until it fills. For photos with a scene.',
  build: 'Create banner',
  building: 'Creating…',
  uploading: 'Uploading photo…',

  step3: '3. How it will look on your site',
  previewNote: 'Your site puts the title and button on top of the photo. Type them here to check they read well.',
  desktop: 'Desktop',
  mobile: 'Phone',
  titleLine1: 'Title',
  titleLine2: 'Title, second line',
  subtitle: 'Subtitle',
  button: 'Button text',
  textNote: 'These texts are not part of the image: you type them in your site panel.',

  warnEdge:
    'The edge of this photo is not a plain backdrop, so the extension may show. Check the sides or use "Crop".',
  warnUpscaled: (w, h) =>
    `The photo is ${w}×${h} px and had to be enlarged. It will look less sharp on a large screen.`,
  alreadyWide: 'The photo is already landscape: it was cropped to fill the slot.',

  download: 'Download JPG',
  saveGallery: 'Save to gallery',
  savedGallery: 'Saved to your gallery',
  fileInfo: (w, h, kb) => `${w}×${h} px · ${kb} KB`,
  nextStep: 'Upload this file in your site panel, on the homepage, as a slide image.',

  errorUpload: 'The photo could not be uploaded.',
  errorBuild: 'The banner could not be created.',
};
