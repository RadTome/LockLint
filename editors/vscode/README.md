# LockLint for VS Code

Lock-aware diagnostics and quick fixes for Postgres migrations in VS Code, powered by the `locklint-lsp` language server.

## Install

### From a VSIX

The extension is not published to the Marketplace yet. Install a packaged VSIX from this directory:

```bash
code --install-extension locklint-vscode-0.1.0.vsix
```

Or open the Extensions view, choose **… → Install from VSIX…**, and select the file.

### Language server

The `@locklint/lsp` package is **not published to npm yet**, so `locklint-lsp` will not be on your PATH after installing the extension. The extension starts whatever command is configured in `locklint.serverPath` (default: `locklint-lsp`).

Until the first npm release, build the server from a checkout and point the setting at a command you can actually run:

```bash
npm run build:lsp
# optional: expose the bin as locklint-lsp on PATH
npm link ./packages/lsp
```

Then in VS Code settings:

```json
{
  "locklint.serverPath": "locklint-lsp"
}
```

`serverPath` is a single command with no arguments, so use the `locklint-lsp` shim (or an absolute path to it) rather than bare `node`. After the first npm release you will also be able to install it globally:

```bash
npm install -g @locklint/lsp
```

## Development

```bash
npm install
npm run compile
# press F5 in VS Code to launch an Extension Development Host
npm run package   # produces locklint-vscode-0.1.0.vsix
```

## Features

- Diagnostics for every open `.sql` file: rule id, severity, lock mode and the suggested fix.
- Quick fixes that apply the generated safe rewrite for a statement.
- MIT licensed. Source: <https://github.com/RadToMe/LockLint>
