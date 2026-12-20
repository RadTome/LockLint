# @locklint/engine

Lock-aware static analysis for Postgres migrations. Pure TypeScript: parses SQL, extracts operations, models Postgres lock modes, evaluates 34 rules, scores risk, applies policy and generates safe multi-step rewrites.

**Status:** not yet published to npm. Until the first release, import it from `packages/engine` in the repository.

```ts
import { analyzeSql } from '@locklint/engine';

const report = analyzeSql('ALTER TABLE users ADD COLUMN plan text NOT NULL;');

console.log(report.summary.score);      // 0-100
console.log(report.summary.grade);      // A-F
for (const finding of report.findings) {
  console.log(finding.ruleId, finding.severity, finding.lock?.level);
  console.log(finding.rewrite);         // safe expand/backfill/contract SQL
}
```

- Deterministic: no clock, network, filesystem or randomness.
- Runs in the browser, Node and edge runtimes.
- Markdown and SARIF formatting included: `formatMarkdown(report)`, `formatSarif(report)`.
- Policy: `{ failOn, postgresVersion, tableSizeHint, rules: { MS001: 'off' } }`.

MIT licensed. Source, rules and docs: <https://github.com/RadToMe/LockLint>.
