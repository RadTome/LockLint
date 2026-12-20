/**
 * Prerender every SPA route to static HTML after `vite build`.
 *
 * Uses Vite's SSR module loader so the React app, TSX and the engine alias are
 * compiled exactly like the client build. Output mirrors the routes as
 * `<path>.html` files, which GitHub Pages serves at clean URLs, plus a
 * `404.html` SPA fallback for unknown deep links.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'apps', 'web');
const DIST = join(WEB, 'dist');
const SITE = (process.env.SITE_URL ?? 'https://radtome.github.io/LockLint').replace(/\/$/, '');

const esc = (value) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Serialize JSON-LD nodes into the single script the client hook also manages,
 * escaping "<" so SQL or titles cannot close the tag.
 */
function jsonLdScripts(nodes) {
  if (nodes.length === 0) return '';
  return `<script type="application/ld+json" id="route-jsonld">${JSON.stringify(nodes).replace(/</g, '\\u003c')}</script>`;
}

/** Replace per-route metadata. Uses replacer functions so "$" in text is safe. */
function withMeta(html, route) {
  const url = `${SITE}${route.path}`;
  const title = esc(route.title);
  const description = esc(route.description);
  const attr = (pattern, value) => (input) =>
    input.replace(pattern, (_, open, _old, close) => `${open}${value}${close}`);

  return [
    (input) => input.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${title}</title>`),
    attr(/(<meta\s+name="description"\s+content=")([^"]*)(")/, description),
    attr(/(<meta\s+property="og:title"\s+content=")([^"]*)(")/, title),
    attr(/(<meta\s+property="og:description"\s+content=")([^"]*)(")/, description),
    attr(/(<meta\s+property="og:url"\s+content=")([^"]*)(")/, url),
    attr(/(<meta\s+name="twitter:title"\s+content=")([^"]*)(")/, title),
    attr(/(<meta\s+name="twitter:description"\s+content=")([^"]*)(")/, description),
    attr(/(<link rel="canonical" href=")([^"]*)(")/, url),
  ].reduce((acc, transform) => transform(acc), html);
}

const vite = await createServer({
  root: WEB,
  logLevel: 'error',
  server: { middlewareMode: true },
  appType: 'custom',
});

try {
  const { PRERENDER_ROUTES, renderRoute, jsonLdForRoute } = await vite.ssrLoadModule('/src/prerender.tsx');
  const template = await readFile(join(DIST, 'index.html'), 'utf8');
  const basePrefix = (process.env.VITE_BASE ?? '/').replace(/\/$/, '');
  const normalizedTemplate = basePrefix
    ? template.replace('href="/guides/"', `href="${basePrefix}/guides/"`)
    : template;

  for (const route of PRERENDER_ROUTES) {
    const markup = renderRoute(route.path);
    if (!markup) throw new Error(`Empty prerender for ${route.path}`);
    const structuredData = jsonLdScripts(jsonLdForRoute(route.path, SITE));
    const html = withMeta(normalizedTemplate, route)
      .replace('<div id="root"></div>', () => `<div id="root">${markup}</div>`)
      .replace('</head>', () => `${structuredData}\n</head>`);
    const target = route.path === '/' ? join(DIST, 'index.html') : join(DIST, `${route.path.slice(1)}.html`);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, html, 'utf8');
  }

  // GitHub Pages serves 404.html for unknown paths. Prerender the not-found route so
  // the fallback has the same chrome (skip link, landmarks) as every other page; the
  // SPA then boots over it.
  const fallback = withMeta(normalizedTemplate, {
    path: '/',
    title: PRERENDER_ROUTES[0].title,
    description: PRERENDER_ROUTES[0].description,
  }).replace('<div id="root"></div>', () => `<div id="root">${renderRoute('/404')}</div>`);
  await writeFile(join(DIST, '404.html'), fallback, 'utf8');

  console.log(`Prerendered ${PRERENDER_ROUTES.length} routes for ${SITE}.`);
} finally {
  await vite.close();
}
