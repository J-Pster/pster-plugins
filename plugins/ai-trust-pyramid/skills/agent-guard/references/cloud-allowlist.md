# Cloud CLI allowlist

**When to read this.** Infrastructure must change only through a sanctioned wrapper (an IaC tool behind an
approval gate), and the agent also has a cloud CLI that could change it directly. This explains the allowlist
model of the `cloud-cli` builtin (`scripts/engine/aws-calls.mjs`), its parameters, and how to adapt it to another cloud.

## Why an allowlist of operations over a denylist of verbs

The first version denied every CLI verb that looked mutating. It blocked work that is not infrastructure:
running a command in a container, invalidating a CDN cache, putting an object in a bucket, publishing a message.
The reworked model is: **deny a mutating verb on an infrastructure service unless the pair is a known operational
pair.** Reads, logs, code deploys through a sanctioned script and message or data operations keep working.

Origin: the first rule blocked `ecs execute-command`, `cloudfront create-invalidation` and `s3api put-object`, which
agents legitimately run; it became a denylist of mutating verbs over an allowlist of operational pairs.

## The model

1. Find calls: each simple command is parsed (see `normalization-pipeline.md`); every token whose program name is the CLI
   (`aws`, `aws.exe`, a path ending in `/aws`) starts a call. Global options that consume a value
   (`--profile`, `--region`, `--output`, `--query`, `--endpoint-url`, ...) are skipped, then the next two non-option words are
   `{service, verb}`.
2. Decide per call, in this order:
   - the pair is in `alwaysDeny` (`s3 mb`, `s3 rb`: creating or removing a bucket) -> deny;
   - the pair has a `conditionalAllow` entry (`ecs update-service`): allowed only with the required args
     (`--force-new-deployment`) and none of the forbidden ones (`--task-definition`, `--desired-count`,
     `--network-configuration`, `--capacity-provider`) -> otherwise deny;
   - the service is not in `infraServices`, or the verb does not match `mutatingVerbs` -> allow;
   - the service is in `strictServices` (`cloudformation`) -> deny: every mutating verb is infrastructure;
   - the pair is in `allowedPairs` -> allow; otherwise deny.
3. The rule's `exemptIf` exempts a command segment whose program is a sanctioned code-deploy script
   (`deploy-lambda-*.sh`): a bare `aws lambda update-function-code` is denied, the sanctioned script that calls it is not,
   and chaining a bare call after the script (`./deploy-lambda-x.sh && aws lambda ...`) is denied. A conditional pair
   (`ecs update-service`) with `--cli-input-json`, `--cli-input-yaml` or a `file://` argument is denied: the file can carry any forbidden argument.
4. `bypass` (default name `infra`) lets a human lift it from the environment.

## Defaults (AWS)

- `infraServices`: about 60 services (compute, network, IAM, databases, queues, CDN, DNS, secrets, pipelines, ...).
- `mutatingVerbs`: `^(create|update|delete|put|attach|detach|modify|associate|disassociate|register|deregister|enable|disable|set|add|remove|tag|untag|apply|change|allocate|release|accept|reject|replace|revoke|authorize|import|restore|promote|deploy|reset)(-|$)`.
  `start`, `stop`, `reboot`, `run`, `publish`, `invoke` are deliberately not listed: they operate things, not change them.
- `allowedPairs`: `ecs run-task|stop-task|execute-command`, `codepipeline start-pipeline-execution|retry-stage-execution|stop-pipeline-execution`,
  `secretsmanager put-secret-value`, `ssm send-command|put-parameter`, `sqs send-message|send-message-batch|delete-message|delete-message-batch|purge-queue|change-message-visibility`,
  `sns publish`, `cloudfront create-invalidation`, `s3api put-object|delete-object|delete-objects|copy-object`, `logs start-query|put-log-events`,
  `ecr put-image`, `ses send-email|send-raw-email|send-templated-email`, `sesv2 send-email`, `states start-execution|stop-execution`,
  `dynamodb put-item|update-item|delete-item|batch-write-item`.
- `alwaysDeny`: `s3 mb`, `s3 rb`. `strictServices`: `cloudformation`. `conditionalAllow`: `ecs update-service`.

Review each default against your own operations before relying on it: an `allowedPair` is a hole the guard agrees to
leave open (for example `ssm put-parameter` can change configuration). Remove pairs you do not need.

## Parameters

Pass any of them as `match.params` of the custom rule, or as the `infra` pack's `cloud` parameter. Arrays REPLACE the
defaults (they do not merge), so copy the default list and edit it:

```json
{ "id": "cloud-cli-infra", "critical": true, "bypass": "infra",
  "match": { "kind": "custom", "builtin": "cloud-cli", "params": { "allowedPairs": ["ecs run-task"] } },
  "exemptIf": ["deploy-lambda[\\w-]*\\.sh"],
  "message": "Do not change infrastructure with the cloud CLI. Edit the IaC layer and use the wrapper." }
```

## Adapting to another cloud

The policy is data, so another cloud is another parameter set, not new code. For a CLI shaped `tool <service> <verb>`:

```json
{ "cli": "gcloud", "infraServices": ["compute", "sql", "iam"], "mutatingVerbs": "^(?:create|delete|update|add-iam-policy-binding)(?:-|$)",
  "allowedPairs": ["compute reset"], "alwaysDeny": [], "strictServices": [], "conditionalAllow": [], "globalValueOptions": ["--project", "--format"] }
```

`engine.test.mjs` runs exactly this policy. A CLI with three levels (`tool group subgroup verb`) needs a `custom` module
instead: use `helpers.normalizeCommand` and `helpers.matchVerb` from the module's third argument.

## Defense in depth

The guard stops an honest mistake. The real boundary is below it: the agent's credentials should not be able to change
infrastructure at all (a role limited to read and operations, with changes only through the wrapper role), and the wrapper
should require a human approval of an exact plan hash. State this wherever the rule is documented; see `residual-holes.md`.

## Not detected

A cloud call through an SDK script (`node deploy.js`), a variable holding the CLI name, `eval`, a quoted program path that
does not look like an executable path, and a CLI behind a shell function. The lower layer (IAM) covers them.
