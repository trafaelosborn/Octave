# Dependency maintenance

Use the Node 24 LTS version specified by `.nvmrc` (24.22.1 or newer).
The root lockfile is authoritative; keep the exact Electron and Forge pins in
`desktop/app/package.json` synchronized whenever they change. The desktop Forge
configuration reads its Electron version from that manifest.

## Validation

CI runs type checking, tests, production build, and npm package validation on
Ubuntu and Windows. A separate dependency-audit job fails on high or critical
production advisories or critical findings anywhere in the locked tree. Run the
same checks locally with:

```sh
npm ci
npm run check
npm pack --dry-run
npm audit --omit=dev
npm audit
```

## December 2026 maintenance baseline

The npm audit before this refresh reported 55 affected entries (4 critical).
The updated tree reports zero production findings, zero critical findings, and
one outstanding high-severity finding in the development dependency `tar`.

The remaining path is Electron Forge's rebuild tool → `node-gyp@12.4.0` →
`tar@7.5.24`. The rebuild tool currently requires node-gyp 12, while the
available node-gyp release that resolves to tar 8 is a major-version change.
Do not force this transitive upgrade without validating native rebuilding and
Windows packaging. Monitor the upstream rebuild dependency and retest before
shipping public installers. Audit results reflect the registry at the time of
the scan, not a guarantee that the application is free of vulnerabilities.

The KaTeX override keeps both Markdown math plugins on the patched root
version. Keep the real Markdown math-rendering regression test when changing
this override.
