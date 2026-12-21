/**
 * Partes deterministas de la búsqueda de foto oficial: extracción de imágenes
 * del HTML de una ficha de producto y filtro de URLs (las URLs vienen de la
 * web, así que nunca deben apuntar a la red interna).
 */
jest.mock('@/lib/api/blob', () => ({ uploadToBlob: jest.fn(async () => null) }));

import { extractImageUrlsFromHtml, isSafePublicUrl } from '@/lib/processing/product-image-search';

describe('extractImageUrlsFromHtml', () => {
  const page = 'https://esika.tiendabelcorp.com.co/perfume-vibranza/p';

  it('lee og:image, twitter:image e image_src, resolviendo rutas relativas', () => {
    const html = `
      <head>
        <meta property="og:image" content="https://cdn.example.com/vibranza_1200.jpg?v=1&amp;w=1200">
        <meta name="twitter:image" content="/img/vibranza-tw.jpg">
        <link rel="image_src" href="//cdn.example.com/vibranza-src.png">
      </head>`;
    expect(extractImageUrlsFromHtml(html, page)).toEqual([
      'https://cdn.example.com/vibranza_1200.jpg?v=1&w=1200',
      'https://esika.tiendabelcorp.com.co/img/vibranza-tw.jpg',
      'https://cdn.example.com/vibranza-src.png',
    ]);
  });

  it('lee Product.image de JSON-LD (string, array, objeto y @graph) e ignora otros tipos', () => {
    const html = `
      <script type="application/ld+json">{"@type":"Organization","logo":"https://x.com/logo.png","image":"https://x.com/org.png"}</script>
      <script type="application/ld+json">{"@type":"Product","image":["https://x.com/a.jpg",{"url":"https://x.com/b.jpg"}]}</script>
      <script type="application/ld+json">{"@graph":[{"@type":["Product","Thing"],"image":{"url":"https://x.com/c.jpg"}}]}</script>
      <script type="application/ld+json">{ roto </script>`;
    expect(extractImageUrlsFromHtml(html, page)).toEqual([
      'https://x.com/a.jpg',
      'https://x.com/b.jpg',
      'https://x.com/c.jpg',
    ]);
  });

  it('deduplica', () => {
    const html = `<meta property="og:image" content="https://x.com/a.jpg"><meta property="og:image:secure_url" content="https://x.com/a.jpg">`;
    expect(extractImageUrlsFromHtml(html, page)).toEqual(['https://x.com/a.jpg']);
  });
});

describe('isSafePublicUrl', () => {
  it('acepta URLs públicas http(s)', () => {
    expect(isSafePublicUrl('https://belcorpcolombia.vtexassets.com/arquivos/ids/1.jpg')).toBe(true);
    expect(isSafePublicUrl('http://example.com/a.png')).toBe(true);
  });

  it('rechaza red interna, otros protocolos y basura', () => {
    for (const u of [
      'http://localhost:3000/api/health',
      'http://127.0.0.1/a',
      'http://10.0.0.5/a',
      'http://192.168.1.1/a',
      'http://172.16.0.1/a',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/a',
      'http://intranet/a',
      'file:///etc/passwd',
      'ftp://example.com/a',
      'no es url',
    ]) {
      expect(isSafePublicUrl(u)).toBe(false);
    }
  });
});
