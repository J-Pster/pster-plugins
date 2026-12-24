# Feature map: schema and check list

A feature map is a committed JSON file that lists every user-facing feature, who can reach it, which screens carry it
and which test covers it. `scripts/feature-map-check.mjs` keeps it honest against the code (no build, under a second).
Copy `feature-map.json` and `feature-map.config.json` from the examples below, write the extractor, then run:

```
node ${CLAUDE_SKILL_DIR}/scripts/feature-map-check.mjs --config=.trust-pyramid/feature-map.config.json
```

## `feature-map.json`

```json
{
  "features": [
    {
      "id": "billing.invoices",
      "title": "Invoice list",
      "userTypes": ["admin", "manager"],
      "routes": ["app/routes.ts/invoices"],
      "twin": "billing.invoices",
      "coveredBy": ["e2e:invoices"]
    },
    {
      "id": "billing.export",
      "title": "Export to CSV",
      "userTypes": ["admin"],
      "routes": ["app/routes.ts/export"],
      "twin": { "none": "real-gap", "ticket": "PROJ-123" },
      "coveredBy": []
    }
  ]
}
```

| Field | Rule |
|---|---|
| `id` | grammar `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$` (an area prefix, then the feature), unique |
| `userTypes` | non-empty, every value in the config's `userTypes` vocabulary |
| `routes` | screen keys exactly as the extractor prints them; one screen belongs to one feature (use `parent` for a feature hosted inside another) |
| `twin` | the id of the same feature on the other platform, or `{ "none": "<reason>", "ticket": "<id>" }`; absent or the bare string `"none"` means undecided (frozen in the `parity` baseline) |
| `coveredBy` | `kind:value` entries; each kind resolves to a file through `coverageResolvers`; none means uncovered (frozen in the `coverage` baseline) |
| `parent` | optional, an existing feature id; the feature inherits the parent's parity decision |

## Parity reason vocabulary (edit per project)

`platform-native`, `desktop-admin`, `token-link-opens-in-browser`, `store-policy`, `modal-in-parent`, `planned`,
`real-gap`. The reasons `planned` and `real-gap` REQUIRE a `ticket` that matches `ticketPattern`: without that
requirement "no twin" turns into a silent excuse.

## `feature-map.config.json`

```json
{
  "map": "feature-map.json",
  "extractor": "node {{EXTRACTOR_SCRIPT}}",
  "userTypes": ["admin", "manager", "member", "public"],
  "reasons": ["platform-native", "desktop-admin", "store-policy", "modal-in-parent", "planned", "real-gap"],
  "ticketReasons": ["planned", "real-gap"],
  "ticketPattern": "^[A-Z][A-Z0-9]+-[0-9]+$",
  "coverageResolvers": { "e2e": "e2e/{value}.spec.ts", "unit": "src/{value}" },
  "sibling": "../{{OTHER_REPO}}/feature-map.json",
  "baselines": {
    "unmapped": "feature-map-unmapped-baseline.json",
    "parity": "feature-map-parity-baseline.json",
    "coverage": "feature-map-coverage-baseline.json"
  }
}
```

Baselines are `{ "maxEntries": 3, "ids": ["a", "b", "c"] }`; `maxEntries` equals the number of ids and only goes down.
`sibling` is REQUIRED when set: a sibling map that is not checked out exits 2 instead of being skipped. Known limit: the
sibling is whatever its default branch holds, so a change that touches both repos passes only after the other merges.

## The extractor (the only framework-specific part)

A command that prints the real screen keys: a JSON array, `{ "keys": [...], "rawCount": n }`, or one key per line.
Use the language's parser (AST), not a regex over text, and make every blind spot loud:

- count the raw tokens (every `Screen` element, every route object) and print them as `rawCount`; the check fails when
  `rawCount` differs from the number of keys, so a shape the extractor cannot parse cannot hide a screen
- fail (non-zero exit) on a second routes array in one file, a routes file no loader reaches, two screens with one key,
  a destructured or aliased screen component
- keep a fixture file per blind spot with the expected output

## Checklist when a screen is added, renamed or removed

1. Run the check; the failure names the screen.
2. Add or update the feature (id, `userTypes`, `routes`, `twin`, `coveredBy`).
3. Never freeze a new screen in a baseline to get green; baselines are for legacy entries and only shrink.
