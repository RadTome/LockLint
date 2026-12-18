# LockLint for VS Code

Lock-aware diagnostics and quick fixes for Postgres migrations in VS Code, powered by the `locklint-lsp` language server.

## Requirements

```bash
npm install -g @locklint/lsp
```

The extension starts `locklint-lsp` on PATH. If it lives elsewhere, set `locklint.serverPath` in settings.

## Development

```bash
npm install
npm run compile
# then press F5 in VS Code to launch an Extension Development Host
```

## Features

- Diagnostics for every open `.sql` file: rule id, severity, lock mode and the suggested fix.
- Quick fixes that apply the generated safe rewrite for a statement.
- MIT licensed. Source: <https://github.com/RadToMe/LockLint>
