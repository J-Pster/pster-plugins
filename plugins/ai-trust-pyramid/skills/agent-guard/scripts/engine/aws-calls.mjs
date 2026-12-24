// aws-calls.mjs: allowlist model for cloud CLIs (default parameters describe the AWS CLI).
//
// A call is {service, verb}. A call is denied when the service is an infrastructure service AND the
// verb mutates AND the pair is not a known operational pair. Everything else is allowed, so reads,
// logs, deploys of code and message operations keep working (see references/cloud-allowlist.md).
// Adapting to another cloud = another policy object (cli name, services, verbs, pairs), no new code.

import { baseName, parseSimple, splitSimpleCommands } from './commands.mjs';

export const DEFAULT_POLICY = {
  cli: 'aws',
  // Options that take a value and may appear before the service.
  globalValueOptions: [
    '--profile', '--region', '--output', '--query', '--endpoint-url', '--ca-bundle', '--color',
    '--cli-read-timeout', '--cli-connect-timeout', '--cli-binary-format', '--cli-input-json',
    '--cli-input-yaml', '--cli-auto-prompt',
  ],
  infraServices: [
    'ec2', 'iam', 'rds', 'ecs', 'eks', 'elbv2', 'elb', 'autoscaling', 'lambda', 'apigateway', 'apigatewayv2',
    'cloudfront', 'route53', 'route53domains', 'acm', 'kms', 'secretsmanager', 'ssm', 'sqs', 'sns', 'events',
    'scheduler', 'logs', 'cloudwatch', 'dynamodb', 's3', 's3api', 's3control', 'elasticache', 'opensearch', 'es',
    'kinesis', 'firehose', 'stepfunctions', 'states', 'cognito-idp', 'cognito-identity', 'ses', 'sesv2', 'wafv2',
    'waf', 'shield', 'backup', 'efs', 'fsx', 'ecr', 'codepipeline', 'codebuild', 'codedeploy', 'cloudformation',
    'cloudtrail', 'config', 'guardduty', 'organizations', 'glue', 'athena', 'sagemaker', 'mq', 'kafka', 'apprunner',
    'amplify', 'transfer', 'batch', 'sso-admin', 'servicediscovery', 'ram',
  ],
  // Verbs that change infrastructure: create-x, delete-x, put-x, ... (followed by "-" or end).
  mutatingVerbs:
    '^(?:create|update|delete|put|attach|detach|modify|associate|disassociate|register|deregister|enable|disable|set|add|remove|tag|untag|apply|change|allocate|release|accept|reject|replace|revoke|authorize|import|restore|promote|deploy|reset)(?:-|$)',
  // Mutating-looking verbs that are operational (running tasks, messages, deploys of code), not infrastructure.
  allowedPairs: [
    'ecs run-task', 'ecs stop-task', 'ecs execute-command',
    'codepipeline start-pipeline-execution', 'codepipeline retry-stage-execution', 'codepipeline stop-pipeline-execution',
    'secretsmanager put-secret-value',
    'ssm send-command', 'ssm put-parameter',
    'sqs send-message', 'sqs send-message-batch', 'sqs delete-message', 'sqs delete-message-batch', 'sqs purge-queue',
    'sqs change-message-visibility',
    'sns publish',
    'cloudfront create-invalidation',
    's3api put-object', 's3api delete-object', 's3api delete-objects', 's3api copy-object',
    'logs start-query', 'logs put-log-events',
    'ecr put-image',
    'ses send-email', 'ses send-raw-email', 'ses send-templated-email', 'sesv2 send-email',
    'states start-execution', 'states stop-execution',
    'dynamodb put-item', 'dynamodb update-item', 'dynamodb delete-item', 'dynamodb batch-write-item',
  ],
  // Always denied, whatever the verb list says (bucket create and remove).
  alwaysDeny: ['s3 mb', 's3 rb'],
  // Services where EVERY mutating verb is denied, even an operational-looking one.
  strictServices: ['cloudformation'],
  // A pair that is allowed only with required args and never with forbidden args.
  conditionalAllow: [
    {
      pair: 'ecs update-service',
      requireArgs: ['--force-new-deployment'],
      forbidArgs: ['--task-definition', '--desired-count', '--network-configuration', '--capacity-provider'],
    },
  ],
};

const ARGUMENT_FILE = /--cli-input-(?:json|yaml)\b|\bfileb?:\/\//i;

/** Merge rule params over the defaults. Arrays replace, they do not concatenate. */
export function resolvePolicy(params = {}) {
  return { ...DEFAULT_POLICY, ...params };
}

/**
 * Find every `<cli> <service> <verb>` in a quote-stripped command.
 * @param {string} code
 * @param {{cli: string, globalValueOptions: string[]}} policy
 * @returns {{service: string, verb: string, args: string}[]}
 */
export function cloudCalls(code, policy = DEFAULT_POLICY) {
  const vopts = new Set(policy.globalValueOptions.map((o) => o.toLowerCase()));
  const calls = [];
  for (const simple of splitSimpleCommands(code)) {
    const p = parseSimple(simple);
    if (!p) continue;
    const tokens = p.tokens;
    for (let k = 0; k < tokens.length; k += 1) {
      if (baseName(tokens[k]) !== policy.cli) continue;
      const positionals = [];
      const options = [];
      let i = k + 1;
      while (i < tokens.length && positionals.length < 2) {
        const t = tokens[i];
        if (t.startsWith('-')) {
          const takesValue = !t.includes('=') && vopts.has(t.toLowerCase());
          options.push(...tokens.slice(i, i + (takesValue ? 2 : 1)));
          i += takesValue ? 2 : 1;
        } else {
          positionals.push(t.toLowerCase());
          i += 1;
        }
      }
      if (positionals.length !== 2) continue;
      const call = { service: positionals[0], verb: positionals[1], args: tokens.slice(i).join(' ') };
      if (ARGUMENT_FILE.test(options.join(' '))) call.argFile = true; // --cli-input-json before the service
      calls.push(call);
    }
  }
  return calls;
}

/**
 * @param {{service: string, verb: string, args: string}[]} calls
 * @param {typeof DEFAULT_POLICY} policy
 * @returns {{call: string, why: string} | null} first denied call, or null when all are allowed
 */
export function checkCloudPolicy(calls, policy = DEFAULT_POLICY) {
  const mutating = new RegExp(policy.mutatingVerbs, 'i');
  const infra = new Set(policy.infraServices);
  const strict = new Set(policy.strictServices);
  const allowed = new Set(policy.allowedPairs);
  const always = new Set(policy.alwaysDeny);
  for (const c of calls) {
    const pair = `${c.service} ${c.verb}`;
    const label = `${policy.cli} ${pair}`;
    if (always.has(pair)) return { call: label, why: 'creating or removing this resource is infrastructure' };
    const cond = policy.conditionalAllow.find((e) => e.pair === pair);
    if (cond) {
      const args = c.args.toLowerCase();
      const okRequired = cond.requireArgs.every((a) => args.includes(a.toLowerCase()));
      // An argument file (--cli-input-json/yaml, file://, fileb://) can carry any forbidden argument unseen.
      const opaque = cond.forbidArgs.length > 0 && (c.argFile === true || ARGUMENT_FILE.test(args));
      const hasForbidden = opaque || cond.forbidArgs.some((a) => args.includes(a.toLowerCase()));
      if (okRequired && !hasForbidden) continue;
      return { call: label, why: `allowed only with ${cond.requireArgs.join(' ')} and without ${cond.forbidArgs.join(', ')}` };
    }
    if (!infra.has(c.service) || !mutating.test(c.verb)) continue;
    if (strict.has(c.service)) return { call: label, why: 'every mutating verb of this service is infrastructure' };
    if (!allowed.has(pair)) return { call: label, why: 'mutating verb on an infrastructure service' };
  }
  return null;
}
