# Security

LockLint never executes SQL and never connects to a database, so the engine's
exposure is limited to parsing untrusted SQL text. Still, reports are welcome.

## Reporting a vulnerability

Please **do not** open a public issue. Use GitHub's private vulnerability
reporting ("Report a vulnerability" on the Security tab) for this repository.

Include:

- the affected package or file,
- a minimal SQL input or reproduction,
- impact (crash, hang, wrong analysis, XSS in the playground, ...),
- the version or commit.

You can expect an acknowledgement within a few days. Please give us a chance
to ship a fix before publishing details.

## Supported versions

The latest release on the `main` branch is supported.
