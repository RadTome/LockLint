/**
 * End-to-end smoke test over the production web build.
 *
 * Serves apps/web/dist with SPA fallback, then verifies:
 * - every sitemap URL resolves (200)
 * - every guide has title/description/canonical/JSON-LD/h1
 * - titles and descriptions are unique
 * - guides need no JavaScript or external assets
 * - the SPA fallback serves the app shell for app routes
 * - robots.txt and llms.txt point at the generated content
 */
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, resolve, sep } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'apps', 'web', 'dist');
const SITE = (process.env.SITE_URL ?? 'https://radtome.github.io/LockLint').replace(/\/$/, '');

const failures = [];
let checks = 0;

function check(condition, label, detail = '') {
  checks++;
  if (!condition) failures.push(`${label}${detail ? `: ${detail}` : ''}`);
}

function contentType(file) {
  return (
    {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.json': 'application/json',
      '.txt': 'text/plain; charset=utf-8',
      '.xml': 'application/xml',
      '.sarif': 'application/json',
    }[extname(file)] ?? 'application/octet-stream'
  );
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

if (!(await exists(join(DIST, 'index.html')))) {
  console.error('Production build not found. Run: npm run build');
  process.exit(1);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400);
    response.end('bad path');
    return;
  }
  const root = resolve(DIST);
  let file = resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(root + sep)) {
    response.writeHead(403);
    response.end('forbidden');
    return;
  }
  if (pathname.endsWith('/')) file = join(file, 'index.html');
  try {
    // GitHub Pages resolves /route to route.html and directories to index.html.
    let info = null;
    try {
      info = await stat(file);
    } catch {
      info = null;
    }
    if (!info && (await exists(`${file}.html`))) file = `${file}.html`;
    else if (info?.isDirectory()) {
      if (await exists(join(file, 'index.html'))) file = join(file, 'index.html');
      else if (await exists(`${file}.html`)) file = `${file}.html`;
    }
    const data = await readFile(file);
    response.writeHead(200, { 'content-type': contentType(file) });
    response.end(data);
  } catch {
    const shell = await readFile(join(DIST, 'index.html'));
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(shell);
  }
});

await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
const { port } = server.address();
const origin = `http://127.0.0.1:${port}`;

try {
  function checkHeadMeta(html, label, expectedUrl) {
    const title = /<title>([^<]+)<\/title>/.exec(html)?.[1] ?? '';
    const desc = /<meta\s+name="description"\s+content="([^"]+)"\s*\/?>/.exec(html)?.[1] ?? '';
    const ogTitle = /<meta\s+property="og:title"\s+content="([^"]+)"\s*\/?>/.exec(html)?.[1] ?? '';
    const ogDesc = /<meta\s+property="og:description"\s+content="([^"]+)"\s*\/?>/.exec(html)?.[1] ?? '';
    const ogUrl = /<meta\s+property="og:url"\s+content="([^"]+)"\s*\/?>/.exec(html)?.[1] ?? '';
    const twTitle = /<meta\s+name="twitter:title"\s+content="([^"]+)"\s*\/?>/.exec(html)?.[1] ?? '';
    const twDesc = /<meta\s+name="twitter:description"\s+content="([^"]+)"\s*\/?>/.exec(html)?.[1] ?? '';
    const canonical = /<link\s+rel="canonical"\s+href="([^"]+)"\s*\/?>/.exec(html)?.[1] ?? '';

    check(Boolean(title) && !title.includes('"'), `${label} has clean title`, title);
    check(Boolean(desc) && !desc.includes('\n'), `${label} has clean meta description`, desc);
    check(Boolean(ogTitle) && ogTitle === title, `${label} og:title matches title`, ogTitle);
    check(Boolean(ogDesc) && ogDesc === desc, `${label} og:description matches description`, ogDesc);
    check(ogUrl === expectedUrl, `${label} og:url matches expected URL`, `${ogUrl} vs ${expectedUrl}`);
    check(Boolean(twTitle) && twTitle === title, `${label} twitter:title matches title`, twTitle);
    check(Boolean(twDesc) && twDesc === desc, `${label} twitter:description matches description`, twDesc);
    check(canonical === expectedUrl, `${label} canonical matches expected URL`, `${canonical} vs ${expectedUrl}`);
    check(!html.includes(`${SITE}/${SITE}`), `${label} has no duplicated SITE_URL`);
  }

  const home = await fetch(`${origin}/`);
  const homeHtml = await home.text();
  check(home.status === 200, 'home returns 200', String(home.status));
  check(homeHtml.includes('<title>LockLint'), 'home has the product title');
  checkHeadMeta(homeHtml, 'home', `${SITE}/`);
  check(homeHtml.includes('id="root"'), 'home has app root');
  check(!/MigraSafe/i.test(homeHtml), 'home has no stale brand text');

  const assetDir = join(DIST, 'assets');
  const jsAssets = (await readdir(assetDir)).filter((file) => file.endsWith('.js'));
  check(jsAssets.length > 0, 'build contains a JS bundle');
  for (const asset of jsAssets) {
    const gzipped = gzipSync(await readFile(join(assetDir, asset))).length;
    check(gzipped < 220 * 1024, `JS gzip budget < 220 KB: ${asset}`, `${(gzipped / 1024).toFixed(1)} KB`);
  }

  const analyzer = await fetch(`${origin}/analyzer`);
  const analyzerHtml = await analyzer.text();
  check(analyzer.status === 200, 'analyzer route returns 200');
  check(analyzerHtml.includes('id="root"'), 'analyzer has app root');
  check(analyzerHtml.includes('Migration analyzer'), 'analyzer route is prerendered');
  checkHeadMeta(analyzerHtml, 'analyzer', `${SITE}/analyzer`);
  check(await exists(join(DIST, '404.html')), '404.html fallback is generated');
  checkHeadMeta(await readFile(join(DIST, '404.html'), 'utf8'), '404.html', `${SITE}/`);

  for (const [route, marker] of [
    ['/docs', 'Everything, in one page.'],
    ['/rules', 'ways a migration can hurt you'],
    ['/rules/add-column-not-null', 'ADD COLUMN NOT NULL without a default'],
  ]) {
    const response = await fetch(`${origin}${route}`);
    const html = await response.text();
    check(response.status === 200, `prerendered route returns 200: ${route}`);
    check(html.includes(marker), `prerendered route has content: ${route}`);
    check(!html.includes('<div id="root"></div>'), `prerendered route has markup: ${route}`);
    checkHeadMeta(html, `prerendered ${route}`, `${SITE}${route}`);
  }

  const unknown = await fetch(`${origin}/definitely-not-a-route`);
  check(unknown.status === 200, 'unknown route gets the SPA fallback');
  check((await unknown.text()).includes('id="root"'), 'SPA fallback contains the app root');

  const sitemapResponse = await fetch(`${origin}/sitemap.xml`);
  const sitemap = await sitemapResponse.text();
  check(sitemapResponse.status === 200, 'sitemap returns 200');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  check(locs.length >= 60, 'sitemap has at least 60 URLs', String(locs.length));
  check(new Set(locs).size === locs.length, 'sitemap URLs are unique');

  const titles = new Map();
  const descriptions = new Map();
  let guideCount = 0;

  for (const loc of locs) {
    check(loc.startsWith(SITE), 'sitemap URL is on the canonical domain', loc);
    const path = loc.slice(SITE.length) || '/';
    const response = await fetch(`${origin}${path}`);
    check(response.status === 200, `sitemap URL responds 200: ${path}`, String(response.status));
    if (!path.startsWith('/guides/') || path === '/guides/') continue;
    guideCount++;
    const html = await response.text();

    const title = /<title>([^<]+)<\/title>/.exec(html)?.[1];
    const description = /<meta name="description" content="([^"]+)"/.exec(html)?.[1];
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
    check(Boolean(title), `guide has title: ${path}`);
    check(Boolean(description), `guide has description: ${path}`);
    check(canonical === loc, `guide canonical matches sitemap: ${path}`, canonical);
    check(/<h1[^>]*>/.test(html), `guide has h1: ${path}`);
    check(html.includes('"@type":"TechArticle"'), `guide has TechArticle JSON-LD: ${path}`);
    check(html.includes('"@type":"FAQPage"'), `guide has FAQ JSON-LD: ${path}`);
    check(html.includes('href="/analyzer"'), `guide links to the analyzer: ${path}`);
    check(!/<script[^>]+src=/.test(html), `guide needs no JS: ${path}`);
    check(!/<link[^>]+rel="stylesheet"/.test(html), `guide has no external CSS: ${path}`);
    check(html.length > 4000, `guide is substantial: ${path}`, String(html.length));
    check(!/MigraSafe/i.test(html), `guide has no stale brand text: ${path}`);

    if (title) {
      check(!titles.has(title), `guide title is unique: ${title}`, titles.get(title));
      titles.set(title, path);
    }
    if (description) {
      check(!descriptions.has(description), `guide description is unique: ${path}`, descriptions.get(description));
      descriptions.set(description, path);
    }
  }

  check(guideCount >= 60, 'at least 60 guide pages checked', String(guideCount));

  const robots = await (await fetch(`${origin}/robots.txt`)).text();
  check(robots.includes(`Sitemap: ${SITE}/sitemap.xml`), 'robots.txt references the sitemap');
  check(robots.includes('Allow: /'), 'robots.txt allows crawling');

  const llms = await (await fetch(`${origin}/llms.txt`)).text();
  check(llms.startsWith('# LockLint'), 'llms.txt has a title');
  check((llms.match(/^- \[/gm) ?? []).length >= 60, 'llms.txt lists the guides');

  const guidesIndex = await fetch(`${origin}/guides/`);
  const guidesHtml = await guidesIndex.text();
  check(guidesIndex.status === 200, 'guides index returns 200');
  check(guidesHtml.includes('Postgres migration safety guides'), 'guides index has content');
} finally {
  await new Promise((resolvePromise) => server.close(resolvePromise));
}

if (failures.length > 0) {
  console.error(`E2E FAILED: ${failures.length} of ${checks} checks failed.`);
  for (const failure of failures.slice(0, 40)) console.error(` - ${failure}`);
  process.exit(1);
}

console.log(`E2E passed: ${checks} checks across the production build.`);
