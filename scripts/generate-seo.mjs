/**
 * Static SEO guide generator.
 *
 * Emits fully rendered HTML (no JS required) for every rule in the engine
 * catalog plus hand-written search-intent pages, along with sitemap.xml,
 * robots.txt, llms.txt, llms-full.txt and rules.json. Run after the engine is built.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRA_PAGES } from './seo-data.mjs';

let RULES;
try {
  ({ RULES } = await import('../packages/engine/dist/index.js'));
} catch {
  console.error('Engine build not found. Run: npm run build:engine');
  process.exit(1);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'apps', 'web', 'public');
const GUIDES = join(PUBLIC, 'guides');
const SITE = (process.env.SITE_URL ?? 'https://radtome.github.io/LockLint').replace(/\/$/, '');
// Set BASE_PATH (e.g. "/locklint") when the site is deployed under a subpath.
const BASE = (process.env.BASE_PATH ?? '').replace(/\/$/, '');

/**
 * Content date for the sitemap and JSON-LD: the checked-out commit date, so
 * generated files only change when the content does. SOURCE_DATE_EPOCH wins
 * when a reproducible build sets it; without git metadata (tarball export) the
 * fallback is fixed rather than "now" so repeated runs are identical.
 */
function sourceDate() {
  const epoch = Number(process.env.SOURCE_DATE_EPOCH);
  if (process.env.SOURCE_DATE_EPOCH && Number.isFinite(epoch)) {
    return new Date(epoch * 1000).toISOString().slice(0, 10);
  }
  try {
    const date = execFileSync('git', ['log', '-1', '--format=%cs'], { cwd: ROOT, encoding: 'utf8' }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  } catch {
    // No git available: use the deterministic fallback below.
  }
  return '1970-01-01';
}

const TODAY = sourceDate();
const RULE_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

const esc = (value = '') =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

/** Prefix root-absolute links when the site is deployed under a subpath (e.g. GitHub Pages). */
const withBase = (html) => (BASE ? html.replace(/(href=")\/(?!\/)/g, `$1${BASE}/`) : html);

const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

const code = (sql, label) => `<div class="code"><div class="code-head">${esc(label)}</div><pre><code>${esc(sql)}</code></pre></div>`;

const CSS = `
:root{--bg:#07080a;--surface:#0d1014;--surface2:#12161c;--line:#222933;--fg:#e9edf2;--muted:#98a3b2;--faint:#7a8492;--accent:#c8f56a;--critical:#ff7a7a;--high:#ffb066;--medium:#ffd85e;--low:#7cc7ff;--info:#9aa5b4;--ok:#78e0a6}
*{box-sizing:border-box}html{color-scheme:dark}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background-image:radial-gradient(60rem 32rem at 85% -10%,rgba(200,245,106,.055),transparent 60%)}
a{color:inherit;text-decoration:none}a:hover{color:var(--accent)}
.skip-link{position:absolute;left:.5rem;top:.5rem;z-index:50;transform:translateY(-6rem);border-radius:.5rem;background:var(--accent);color:#101503;padding:.5rem 1rem;font-size:13px;font-weight:700;transition:transform .15s}
.skip-link:focus{transform:translateY(0)}
.wrap{max-width:900px;margin:0 auto;padding:0 22px}
header.site{border-bottom:1px solid var(--line);background:rgba(7,8,10,.85);backdrop-filter:blur(8px);position:sticky;top:0;z-index:10}
header.site .wrap{display:flex;align-items:center;justify-content:space-between;height:60px;gap:16px}
.brand{display:flex;align-items:center;gap:9px;font-weight:700;font-size:16px;letter-spacing:-.01em}.brand svg{width:26px;height:26px}.brand b{color:var(--accent);font-weight:700}
header nav{display:flex;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--muted)}header nav a{padding:6px 9px;border-radius:8px}header nav a:hover{background:var(--surface2);color:var(--fg)}
main{padding:34px 0 64px}
.crumbs{font-size:11px;color:var(--faint);margin-bottom:22px}.crumbs a{color:var(--muted)}.crumbs span{color:var(--muted)}
.tags{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}
.tag{display:inline-flex;align-items:center;border:1px solid var(--line);background:var(--surface2);border-radius:999px;padding:3px 9px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.tag.sev-critical{color:var(--critical);border-color:rgba(255,122,122,.3);background:rgba(255,122,122,.08)}
.tag.sev-high{color:var(--high);border-color:rgba(255,176,102,.3);background:rgba(255,176,102,.08)}
.tag.sev-medium{color:var(--medium);border-color:rgba(255,216,94,.3);background:rgba(255,216,94,.08)}
.tag.sev-low{color:var(--low);border-color:rgba(124,199,255,.3);background:rgba(124,199,255,.08)}
.tag.sev-info{color:var(--info)}
h1{font-size:clamp(28px,5vw,40px);line-height:1.1;letter-spacing:-.03em;margin:0 0 16px}
h2{font-size:20px;letter-spacing:-.01em;margin:36px 0 10px}
h3{font-size:14px;margin:18px 0 6px}
p{margin:0 0 13px;color:var(--muted)}strong{color:var(--fg)}
.lede{font-size:17px;line-height:1.65;color:#b8c2cf;margin-bottom:22px}
.callout{border:1px solid var(--line);background:var(--surface);border-left:3px solid var(--high);border-radius:10px;padding:12px 14px;margin:18px 0;color:var(--muted);font-size:13px}
.callout strong{color:var(--fg)}
.code{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#0a0c0f;margin:12px 0 20px}
.code-head{border-bottom:1px solid var(--line);padding:6px 12px;font:600 10px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--faint);text-transform:uppercase;letter-spacing:.08em;background:var(--surface)}
pre{margin:0;padding:14px 16px;overflow-x:auto;font:12.5px/1.7 ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace;color:#d7dee7}
code{font-family:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace}p code,li code{background:var(--surface2);border-radius:4px;padding:1px 5px;font-size:12.5px;color:var(--fg)}
ul,ol{padding-left:22px;color:var(--muted)}li{margin:5px 0}
.checklist{list-style:none;padding:0;display:grid;gap:6px}.checklist li{padding-left:24px;position:relative}.checklist li:before{content:"✓";position:absolute;left:0;color:var(--accent);font-weight:700}
.cards{list-style:none;padding:0;display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(240px,1fr))}.cards li{margin:0}.cards a{display:flex;flex-direction:column;gap:4px;height:100%;border:1px solid var(--line);border-radius:12px;padding:13px;background:var(--surface);transition:.15s}.cards a:hover{border-color:#333d4a;background:var(--surface2);color:inherit}.cards strong{font-size:13px;line-height:1.4}.cards span:last-child{font-size:11.5px;color:var(--faint);line-height:1.5}
.links{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:8px}.links a{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:4px 10px;background:var(--surface)}.links a:hover{border-color:var(--accent);color:var(--accent)}
.faq{border-top:1px solid var(--line);margin-top:40px;padding-top:8px}.faq h3{font-size:15px;margin-top:20px}.faq p{font-size:13.5px}
.cta{margin-top:44px;border:1px solid rgba(200,245,106,.25);background:rgba(200,245,106,.05);border-radius:18px;padding:22px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px}.cta h2{margin:0 0 4px;font-size:19px}.cta p{margin:0;font-size:12.5px}
.button{display:inline-flex;align-items:center;gap:8px;background:var(--accent);color:#101503;font-weight:700;font-size:13px;border-radius:10px;padding:10px 15px;white-space:nowrap}.button:hover{background:#a8d94a;color:#101503}
footer.site{border-top:1px solid var(--line);padding:22px 0;font-size:11px;color:var(--faint)}footer.site .wrap{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between}footer.site p{margin:0;color:var(--faint)}footer.site a{color:var(--muted)}
.index-group{margin-top:26px}.index-group h2{font-size:16px;border-bottom:1px solid var(--line);padding-bottom:8px}
@media(max-width:640px){header.site .wrap{height:auto;flex-wrap:wrap;padding:10px 0;gap:8px}header nav{width:100%;overflow-x:auto;flex-wrap:nowrap;scrollbar-width:none}header nav::-webkit-scrollbar{display:none}header nav a{white-space:nowrap}.cta{flex-direction:column;align-items:flex-start}h1{font-size:30px}}
`.trim();

function page({ path, title, description, tags = [], body, faqs = [] }) {
  const canonical = `${SITE}${path}`;
  const article = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: title,
    description,
    url: canonical,
    datePublished: TODAY,
    dateModified: TODAY,
    proficiencyLevel: 'Expert',
    inLanguage: 'en',
    author: { '@type': 'Organization', name: 'LockLint', url: SITE },
    publisher: { '@type': 'Organization', name: 'LockLint', url: SITE },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE}/guides/` },
      { '@type': 'ListItem', position: 3, name: title, item: canonical },
    ],
  };
  const faqLd =
    faqs.length > 0
      ? {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: faqs.map((faq) => ({
            '@type': 'Question',
            name: faq.q,
            acceptedAnswer: { '@type': 'Answer', text: faq.a },
          })),
        }
      : null;

  const faqHtml =
    faqs.length > 0
      ? `<section class="faq"><h2>FAQ</h2>${faqs
          .map((faq) => `<h3>${esc(faq.q)}</h3><p>${esc(faq.a)}</p>`)
          .join('')}</section>`
      : '';

  return withBase(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · LockLint</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index,follow">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="LockLint">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="LockLint social card: catch the Postgres migration that will lock production before it merges.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${SITE}/og.png">
<meta name="twitter:image:alt" content="LockLint social card: catch the Postgres migration that will lock production before it merges.">
<meta name="theme-color" content="#07080a">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>${CSS}</style>
${jsonLd(article)}
${jsonLd(breadcrumb)}
${faqLd ? jsonLd(faqLd) : ''}
</head>
<body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="site"><div class="wrap"><a class="brand" href="/">
<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 4.5 25.5 8v7.2c0 5.7-3.9 10.1-9.5 11.8-5.6-1.7-9.5-6.1-9.5-11.8V8L16 4.5Z" fill="none" stroke="#c8f56a" stroke-width="1.7" stroke-linejoin="round"/><ellipse cx="16" cy="11.5" rx="4.6" ry="1.8" fill="none" stroke="#c8f56a" stroke-width="1.5"/><path d="M11.4 11.5v5.2c0 1 2.1 1.8 4.6 1.8s4.6-.8 4.6-1.8v-5.2" fill="none" stroke="#c8f56a" stroke-width="1.5"/></svg>
Lock<b>Lint</b></a>
<nav><a href="/analyzer">Analyzer</a><a href="/rules">Rules</a><a href="/docs">Docs</a></nav>
</div></header>
<main class="wrap" id="main-content" tabindex="-1">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/guides/">Guides</a> / <span>${esc(tags[0] ?? title)}</span></nav>
${body}
<div class="cta"><div><h2>Check your migration in 10 seconds.</h2><p>Free, private, browser-based. No account. ${RULES.length} lock-aware rules.</p></div><a class="button" href="/analyzer">Open the analyzer →</a></div>
${faqHtml}
</main>
<footer class="site"><div class="wrap"><p>© 2026 LockLint · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p><p>Static analysis only. It never executes SQL or connects to a database.</p></div></footer>
</body>
</html>`);
}

function relatedRules(rules) {
  if (rules.length === 0) return '';
  return `<h2>Related rules</h2><ul class="cards">${rules
    .map(
      (rule) => `<li><a href="/guides/${rule.slug}/"><span class="tag">${rule.id}</span><strong>${esc(rule.title)}</strong><span>${esc(rule.summary.slice(0, 130))}…</span></a></li>`,
    )
    .join('')}</ul>`;
}

function rulePage(rule) {
  const related = RULES.filter((item) => item.id !== rule.id && item.category === rule.category).slice(0, 4);
  const relatedGuides = EXTRA_PAGES.filter((entry) => entry.ruleIds.includes(rule.id)).slice(0, 3);
  const faqs = [
    {
      q: `What lock does ${rule.title.toLowerCase()} take?`,
      a: rule.lock,
    },
    {
      q: `Is ${rule.id} enabled by default?`,
      a: `Yes. ${rule.id} runs with severity ${rule.severity}. Your policy's failOn threshold decides whether it fails CI; you can also set it to off, warn or error.`,
    },
    {
      q: 'Can LockLint tell me exactly how long it will take?',
      a: 'No static tool can. It reports the lock mode and a duration category (metadata, scan, rewrite, index build). A table-size hint escalates severity for slow operations.',
    },
    {
      q: 'Does LockLint execute my migration?',
      a: 'Never. It is a pure parser and rule engine over the SQL text. No database connection is made.',
    },
  ];
  const body = `
    <div class="tags"><span class="tag sev-${rule.severity}">${rule.severity}</span><span class="tag">${rule.id}</span><span class="tag">${rule.category}</span></div>
    <h1>${esc(rule.title)} in Postgres</h1>
    <p class="lede">${esc(rule.summary)}</p>
    <h2>Why it is dangerous</h2><p>${esc(rule.why)}</p>
    <div class="callout"><strong>Lock behavior.</strong> ${esc(rule.lock)}</div>
    <h2>The dangerous SQL</h2>${code(rule.badExample, 'migration.sql · before')}
    <h2>The safe pattern</h2><p>Multi-step migrations are usually safer than one clever statement. Always test the exact sequence on a production-sized copy.</p>${code(rule.goodExample, 'migration.sql · after')}
    <h2>How LockLint reports it</h2>
    <p>${rule.id} appears in the report with the affected table, the lock mode, a severity and a generated rewrite when one is available. The same rule powers the browser analyzer and the CLI (pretty, GitHub annotations, JSON, Markdown, SARIF, JUnit and HTML).</p>
    ${relatedRules(related)}
    ${
      relatedGuides.length
        ? `<h2>Practical guides</h2><ul class="links">${relatedGuides.map((entry) => `<li><a href="/guides/${entry.slug}/">${esc(entry.title)}</a></li>`).join('')}</ul>`
        : ''
    }`;
  return page({
    path: `/guides/${rule.slug}/`,
    title: `${rule.title} in Postgres`,
    description: rule.summary,
    tags: [rule.id, rule.title],
    body,
    faqs,
  });
}

function extraPage(entry) {
  const rules = entry.ruleIds.map((id) => RULE_BY_ID.get(id)).filter(Boolean);
  const lock = rules[0]?.lock ?? 'See the related rules for lock details.';
  const faqs = entry.faqs ?? [];
  const otherGuides = EXTRA_PAGES.filter((other) => other.slug !== entry.slug)
    .sort((a, b) => {
      const overlap = (candidate) => candidate.ruleIds.filter((id) => entry.ruleIds.includes(id)).length;
      return overlap(b) - overlap(a);
    })
    .slice(0, 3);
  const body = `
    <div class="tags"><span class="tag">Guide</span>${rules
      .slice(0, 3)
      .map((rule) => `<a class="tag" href="/guides/${rule.slug}/">${rule.id}</a>`)
      .join('')}</div>
    <h1>${esc(entry.title)}</h1>
    <p class="lede">${esc(entry.intro)}</p>
    <h2>What happens in Postgres</h2><p>${esc(entry.whatHappens)}</p>
    <div class="callout"><strong>Lock behavior.</strong> ${esc(lock)}</div>
    <h2>The risky pattern</h2>${code(entry.badSql, 'migration.sql · risky')}
    <h2>A safer pattern</h2><p>The exact sequence depends on your app rollout, but the shape is consistent: take the smallest lock possible, do slow work separately, and remove the old shape only after nothing uses it.</p>${code(entry.goodSql, 'migration.sql · safer')}
    <h2>Checklist</h2><ul class="checklist">${entry.checklist.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
    ${relatedRules(rules)}
    ${
      otherGuides.length
        ? `<h2>Keep reading</h2><ul class="links">${otherGuides.map((other) => `<li><a href="/guides/${other.slug}/">${esc(other.title)}</a></li>`).join('')}</ul>`
        : ''
    }`;
  return page({
    path: `/guides/${entry.slug}/`,
    title: entry.title,
    description: entry.description,
    tags: [entry.title],
    body,
    faqs,
  });
}

function indexPath(entries) {
  const ruleLinks = RULES.map(
    (rule) => `<li><a href="/guides/${rule.slug}/"><span class="tag sev-${rule.severity}">${rule.id} ${rule.severity}</span><strong>${esc(rule.title)}</strong><span>${esc(rule.summary.slice(0, 120))}…</span></a></li>`,
  ).join('');
  const guideLinks = entries
    .map(
      (entry) => `<li><a href="/guides/${entry.slug}/"><span class="tag">Guide</span><strong>${esc(entry.title)}</strong><span>${esc(entry.description)}</span></a></li>`,
    )
    .join('');
  const body = `
    <div class="tags"><span class="tag">${RULES.length + entries.length} guides</span><span class="tag">Postgres 9–18</span></div>
    <h1>Postgres migration safety guides</h1>
    <p class="lede">Every rule in LockLint, plus practical guides for the ORMs, tools and failure modes that show up in real production migrations.</p>
    <div class="index-group"><h2>Rule reference</h2><ul class="cards">${ruleLinks}</ul></div>
    <div class="index-group"><h2>Practical guides</h2><ul class="cards">${guideLinks}</ul></div>`;
  return page({
    path: '/guides/',
    title: 'Postgres migration safety guides',
    description: 'Lock-aware Postgres migration guides: every LockLint rule plus ORM, CI and zero-downtime playbooks.',
    tags: ['All guides'],
    body,
  });
}

function sitemap(paths) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths
  .map(
    (path) => `  <url><loc>${SITE}${path}</loc><lastmod>${TODAY}</lastmod><changefreq>${path === '/' ? 'weekly' : 'monthly'}</changefreq><priority>${path === '/' ? '1.0' : path === '/analyzer' ? '0.9' : '0.7'}</priority></url>`,
  )
  .join('\n')}
</urlset>
`;
}

const ROBOTS = `User-agent: *
Allow: /

Sitemap: ${SITE}/sitemap.xml
`;

function llms(entries) {
  return `# LockLint

> Lock-aware static analysis for Postgres migrations. Free, open-source (MIT) browser analyzer, CLI, GitHub Action and engine. It never executes SQL or connects to a database.

## Product
- [Migration analyzer](${SITE}/analyzer): paste SQL, get lock modes, severity, score and safe rewrites.
- [Rule catalog](${SITE}/rules): ${RULES.length} documented rules (${RULES[0]?.id ?? 'MS001'}–${RULES.at(-1)?.id ?? 'MS034'}).
- [Documentation](${SITE}/docs): CLI, GitHub Action, engine library and policy config.
- [Guide library](${SITE}/guides/): every rule plus practical ORM and zero-downtime playbooks.
- [Source code](https://github.com/RadToMe/LockLint): MIT licensed, free to self-host.

## Machine-readable
- [llms-full.txt](${SITE}/llms-full.txt): the full Markdown documentation, every rule and guide with SQL.
- [rules.json](${SITE}/rules.json): structured rule catalog with ids, summaries, lock behavior and guide URLs.

## Guides
${RULES.map((rule) => `- [${rule.id}: ${rule.title}](${SITE}/guides/${rule.slug}/): ${rule.summary}`).join('\n')}
${entries.map((entry) => `- [${entry.title}](${SITE}/guides/${entry.slug}/): ${entry.description}`).join('\n')}
`;
}

function ruleMarkdown(rule) {
  return `## ${rule.id}: ${rule.title}

- Severity: ${rule.severity}
- Category: ${rule.category}
- Lock: ${rule.lock}
- Guide: ${SITE}/guides/${rule.slug}/

${rule.summary}

### Why it is dangerous

${rule.why}

### Dangerous SQL

\`\`\`sql
${rule.badExample}
\`\`\`

### Safe pattern

\`\`\`sql
${rule.goodExample}
\`\`\`
`;
}

function guideMarkdown(entry) {
  return `## ${entry.title}

- Guide: ${SITE}/guides/${entry.slug}/
- Related rules: ${entry.ruleIds.join(', ')}

${entry.description}

${entry.intro}

### What happens in Postgres

${entry.whatHappens}

### Risky SQL

\`\`\`sql
${entry.badSql}
\`\`\`

### Safer SQL

\`\`\`sql
${entry.goodSql}
\`\`\`

### Checklist

${entry.checklist.map((item) => `- ${item}`).join('\n')}

### FAQ

${entry.faqs.map((faq) => `**${faq.q}**\n\n${faq.a}`).join('\n\n')}
`;
}

function llmsFull(entries) {
  return `# LockLint - full documentation

> Lock-aware static analysis for Postgres migrations. Free, open-source (MIT) browser analyzer, CLI, GitHub Action and engine. It never executes SQL or connects to a database.

Generated ${TODAY} from the rule catalog and the guide library. Site: ${SITE}

## Rule reference

${RULES.map(ruleMarkdown).join('\n')}

## Practical guides

${entries.map(guideMarkdown).join('\n')}
`;
}

function rulesJson() {
  return `${JSON.stringify(
    {
      generated: TODAY,
      site: SITE,
      count: RULES.length,
      rules: RULES.map((rule) => ({
        id: rule.id,
        title: rule.title,
        summary: rule.summary,
        severity: rule.severity,
        category: rule.category,
        lock: rule.lock,
        guide: `${SITE}/guides/${rule.slug}/`,
      })),
    },
    null,
    2,
  )}\n`;
}

async function main() {
  if (RULES.length < 30) throw new Error(`Expected at least 30 rules, found ${RULES.length}`);
  if (EXTRA_PAGES.length < 30) throw new Error(`Expected at least 30 extra guides, found ${EXTRA_PAGES.length}`);

  const allSlugs = [...RULES.map((rule) => rule.slug), ...EXTRA_PAGES.map((entry) => entry.slug)];
  if (new Set(allSlugs).size !== allSlugs.length) throw new Error('Duplicate guide slug detected');

  for (const entry of EXTRA_PAGES) {
    if (!entry.slug || !entry.title || !entry.intro || !entry.whatHappens || !entry.badSql || !entry.goodSql) {
      throw new Error(`Incomplete SEO entry: ${entry.slug}`);
    }
    for (const id of entry.ruleIds) {
      if (!RULE_BY_ID.has(id)) throw new Error(`Unknown rule ${id} referenced by ${entry.slug}`);
    }
    if (entry.faqs.length < 2) throw new Error(`SEO entry needs at least 2 FAQs: ${entry.slug}`);
  }

  await rm(GUIDES, { recursive: true, force: true });
  await mkdir(GUIDES, { recursive: true });

  let count = 0;
  for (const rule of RULES) {
    const html = rulePage(rule);
    if (html.length < 4000) throw new Error(`Rule page too thin: ${rule.slug}`);
    await mkdir(join(GUIDES, rule.slug), { recursive: true });
    await writeFile(join(GUIDES, rule.slug, 'index.html'), html, 'utf8');
    count++;
  }
  for (const entry of EXTRA_PAGES) {
    const html = extraPage(entry);
    if (html.length < 4000) throw new Error(`Guide page too thin: ${entry.slug}`);
    await mkdir(join(GUIDES, entry.slug), { recursive: true });
    await writeFile(join(GUIDES, entry.slug, 'index.html'), html, 'utf8');
    count++;
  }
  await writeFile(join(GUIDES, 'index.html'), indexPath(EXTRA_PAGES), 'utf8');

  const corePaths = [
    '/',
    '/analyzer',
    '/rules',
    '/docs',
    '/guides/',
    '/privacy',
    '/terms',
    ...RULES.map((rule) => `/rules/${rule.slug}`),
  ];
  const guidePaths = allSlugs.map((slug) => `/guides/${slug}/`);
  await writeFile(join(PUBLIC, 'sitemap.xml'), sitemap([...corePaths, ...guidePaths]), 'utf8');
  await writeFile(join(PUBLIC, 'robots.txt'), ROBOTS, 'utf8');
  await writeFile(join(PUBLIC, 'llms.txt'), llms(EXTRA_PAGES), 'utf8');
  await writeFile(join(PUBLIC, 'llms-full.txt'), llmsFull(EXTRA_PAGES), 'utf8');
  await writeFile(join(PUBLIC, 'rules.json'), rulesJson(), 'utf8');

  console.log(
    `Generated ${count} static guides (${RULES.length} rules + ${EXTRA_PAGES.length} practical), sitemap with ${corePaths.length + guidePaths.length} URLs, robots.txt, llms.txt, llms-full.txt and rules.json (dated ${TODAY}).`,
  );
}

await main();
