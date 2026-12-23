import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_REPO = 'RadToMe/LockLint';
const HISTORY_PATH = path.resolve('stats/history.json');
const REPORT_PATH = path.resolve('STATS.md');
const MAX_HISTORY_ROWS_IN_REPORT = 30;

const NPM_PACKAGES = [
  { name: 'locklint', slug: 'locklint' },
  { name: '@locklint/engine', slug: '@locklint%2Fengine' },
  { name: '@locklint/lsp', slug: '@locklint%2Flsp' },
];

/**
 * Fetch JSON from an HTTP endpoint, returning null when `allow404` is true and status is 404.
 */
async function fetchJson(url, { headers = {}, allow404 = false } = {}) {
  const res = await fetch(url, { headers });
  if (allow404 && res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} for ${url}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return res.json();
}

function formatCount(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('en-US');
}

function formatNpmCell(value, published) {
  if (!published) {
    return '_not published_';
  }
  return formatCount(value);
}

/**
 * Load existing daily snapshots from stats/history.json if present.
 */
export function loadHistory(historyPath = HISTORY_PATH) {
  if (!fs.existsSync(historyPath)) {
    return { version: 1, snapshots: [] };
  }
  const raw = fs.readFileSync(historyPath, 'utf8').trim();
  if (!raw) {
    return { version: 1, snapshots: [] };
  }
  const parsed = JSON.parse(raw);
  return {
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
  };
}

/**
 * Insert or replace the snapshot for `snapshot.date`, keeping snapshots sorted ascending by date.
 */
export function upsertSnapshot(history, snapshot) {
  const byDate = new Map(history.snapshots.map((entry) => [entry.date, entry]));
  byDate.set(snapshot.date, snapshot);
  const snapshots = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  return {
    version: history.version ?? 1,
    snapshots,
  };
}

async function fetchNpmStats() {
  const results = {};
  for (const pkg of NPM_PACKAGES) {
    const [wk, mo] = await Promise.all([
      fetchJson(`https://api.npmjs.org/downloads/point/last-week/${pkg.slug}`, { allow404: true }),
      fetchJson(`https://api.npmjs.org/downloads/point/last-month/${pkg.slug}`, { allow404: true }),
    ]);

    const published = wk !== null || mo !== null;
    results[pkg.name] = {
      published,
      lastWeek: wk?.downloads ?? null,
      lastMonth: mo?.downloads ?? null,
    };
  }
  return results;
}

async function fetchGitHubStats(repoSlug, ghToken, trafficToken) {
  const baseHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'LockLint-Stats-Bot',
  };
  if (ghToken) {
    baseHeaders.Authorization = `Bearer ${ghToken}`;
  }

  const repo = await fetchJson(`https://api.github.com/repos/${repoSlug}`, { headers: baseHeaders });
  const github = {
    stars: repo.stargazers_count ?? 0,
    forks: repo.forks_count ?? 0,
    openIssues: repo.open_issues_count ?? 0,
    watchers: repo.subscribers_count ?? 0,
  };

  let traffic = null;
  if (trafficToken) {
    const trafficHeaders = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${trafficToken}`,
      'User-Agent': 'LockLint-Stats-Bot',
    };
    try {
      const [views, clones] = await Promise.all([
        fetchJson(`https://api.github.com/repos/${repoSlug}/traffic/views`, { headers: trafficHeaders }),
        fetchJson(`https://api.github.com/repos/${repoSlug}/traffic/clones`, { headers: trafficHeaders }),
      ]);
      traffic = {
        views14d: views.count ?? 0,
        uniqueVisitors14d: views.uniques ?? 0,
        clones14d: clones.count ?? 0,
        uniqueCloners14d: clones.uniques ?? 0,
      };
    } catch (err) {
      console.warn(`Warning: failed to fetch GitHub traffic stats (${err.message}). Continuing without traffic data.`);
    }
  }

  return { github, traffic };
}

/**
 * Render STATS.md from the latest snapshot and historical snapshots.
 */
export function renderReport(history, repoSlug = DEFAULT_REPO) {
  const latest = history.snapshots.at(-1);
  if (!latest) {
    throw new Error('Cannot render report without at least one snapshot.');
  }

  const npmRows = NPM_PACKAGES.map((pkg) => {
    const stats = latest.npm?.[pkg.name] ?? { published: false, lastWeek: null, lastMonth: null };
    return `| \`${pkg.name}\` | ${formatNpmCell(stats.lastWeek, stats.published)} | ${formatNpmCell(stats.lastMonth, stats.published)} |`;
  });

  const trafficSection = latest.traffic
    ? [
        '## GitHub Traffic (14-Day Rolling Window)',
        '',
        '| Metric | Total | Unique |',
        '| :--- | ---: | ---: |',
        `| Views | ${formatCount(latest.traffic.views14d)} | ${formatCount(latest.traffic.uniqueVisitors14d)} |`,
        `| Clones | ${formatCount(latest.traffic.clones14d)} | ${formatCount(latest.traffic.uniqueCloners14d)} |`,
      ]
    : [
        '## GitHub Traffic (14-Day Rolling Window)',
        '',
        '_Not configured. Create a GitHub App with **Administration: Read** installed on this repository and add `STATS_APP_ID` and `STATS_APP_PRIVATE_KEY` as repository secrets to include 14-day view and clone metrics._',
      ];

  const recentHistory = [...history.snapshots].reverse().slice(0, MAX_HISTORY_ROWS_IN_REPORT);
  const historyRows = recentHistory.map((entry) => {
    const cliWk = entry.npm?.locklint?.published ? formatCount(entry.npm.locklint.lastWeek) : '—';
    const engWk = entry.npm?.['@locklint/engine']?.published ? formatCount(entry.npm['@locklint/engine'].lastWeek) : '—';
    const lspWk = entry.npm?.['@locklint/lsp']?.published ? formatCount(entry.npm['@locklint/lsp'].lastWeek) : '—';
    const stars = formatCount(entry.github?.stars);
    const forks = formatCount(entry.github?.forks);
    const views = entry.traffic ? formatCount(entry.traffic.views14d) : '—';
    const clones = entry.traffic ? formatCount(entry.traffic.clones14d) : '—';
    return `| ${entry.date} | ${cliWk} | ${engWk} | ${lspWk} | ${stars} | ${forks} | ${views} | ${clones} |`;
  });

  return [
    '# LockLint Stats',
    '',
    `Public download and repository metrics for [${repoSlug}](https://github.com/${repoSlug}).`,
    '',
    `_Last updated: ${latest.date} (UTC) · Full historical JSON: [stats/history.json](stats/history.json)_`,
    '',
    '## npm Downloads',
    '',
    '| Package | Last 7 Days | Last 30 Days |',
    '| :--- | ---: | ---: |',
    ...npmRows,
    '',
    '## GitHub Repository',
    '',
    '| Metric | Count |',
    '| :--- | ---: |',
    `| Stars | ${formatCount(latest.github?.stars)} |`,
    `| Forks | ${formatCount(latest.github?.forks)} |`,
    `| Open Issues | ${formatCount(latest.github?.openIssues)} |`,
    `| Watchers | ${formatCount(latest.github?.watchers)} |`,
    '',
    ...trafficSection,
    '',
    `## Daily History (Latest ${recentHistory.length} Snapshot${recentHistory.length === 1 ? '' : 's'})`,
    '',
    '| Date (UTC) | `locklint` /wk | `engine` /wk | `lsp` /wk | Stars | Forks | Views (14d) | Clones (14d) |',
    '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...historyRows,
    '',
  ].join('\n');
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const repoSlug = process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
  const ghToken = process.env.GH_TOKEN || '';
  const trafficToken = process.env.TRAFFIC_TOKEN || '';

  const now = new Date();
  const date = now.toISOString().split('T')[0];

  const [npm, { github, traffic }] = await Promise.all([
    fetchNpmStats(),
    fetchGitHubStats(repoSlug, ghToken, trafficToken),
  ]);

  const snapshot = {
    date,
    updatedAt: now.toISOString(),
    npm,
    github,
    traffic,
  };

  const history = upsertSnapshot(loadHistory(), snapshot);
  const report = renderReport(history, repoSlug);

  if (dryRun) {
    console.log(report);
    return;
  }

  fs.mkdirSync(path.dirname(HISTORY_PATH), { recursive: true });
  fs.writeFileSync(HISTORY_PATH, `${JSON.stringify(history, null, 2)}\n`);
  fs.writeFileSync(REPORT_PATH, report);
  console.log(`Updated stats for ${date} (${history.snapshots.length} total snapshot(s)).`);
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
