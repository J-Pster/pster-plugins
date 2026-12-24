# Husky `prepare` snippet

Hooks that are never installed enforce nothing. On Windows, `node_modules/.bin/husky` is a shell shim: spawning it from node does nothing and exits quietly, so `core.hooksPath` is never set. Import husky through node instead, inline in `package.json` (not from a file under `tools/`: container builds run `npm ci` before copying that folder).

Put this in `package.json` under `scripts`:

```json
"prepare": "node -e \"import('husky').then(m => { const r = m.default(); if (r) console.log(r); }).catch(e => { if (e && e.code === 'ERR_MODULE_NOT_FOUND' && /husky/.test(e.message)) process.exit(0); console.error(e); process.exit(1); })\""
```

Behavior:

- The ONLY silent exit is `ERR_MODULE_NOT_FOUND` for the `husky` package (a production image or `--omit=dev` install has no husky).
- Husky's own skip signals (`HUSKY=0`, "`.git` can't be found") are returned as messages by its `default()` function and are printed, not treated as failures.
- Any other error rethrows and fails the install, so a broken hook setup is loud.

Acceptance, after `npm install`:

```sh
git config core.hooksPath
```

must print `.husky/_`. If it prints nothing, the hooks are not active: fix that before calling the gate wired. `trust-coverage` applies the same test.

Then create the hook files from `templates/husky/` (`pre-commit`, `pre-push`, `commit-msg`) and `templates/run.sh` as `scripts/lint/run.sh`.
