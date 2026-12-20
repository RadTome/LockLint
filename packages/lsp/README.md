# @locklint/lsp

Language Server for [LockLint](https://github.com/RadToMe/LockLint): live, lock-aware diagnostics for Postgres migrations in any editor with an LSP client.

**Status:** not yet published to npm. Until the first release, build it from the repository with `npm run build:lsp` (the binary is `locklint-lsp`).

After the first npm release:

```bash
npm install -g @locklint/lsp
# exposes: locklint-lsp
```

Zero runtime dependencies beyond the engine. Full-text document sync, push diagnostics, MIT licensed.

## Helix

```toml
# languages.toml
[language-server.locklint]
command = "locklint-lsp"

[[language]]
name = "sql"
language-servers = ["locklint"]
```

## Neovim

```lua
vim.lsp.start({
  name = "locklint",
  cmd = { "locklint-lsp" },
  root_dir = vim.fn.getcwd(),
})
```

## VS Code / Zed / other clients

Any client that can launch a stdio language server works: point it at `locklint-lsp` for `sql` files. Diagnostics include the rule id (`MS001`...), the lock mode and the suggested fix.
