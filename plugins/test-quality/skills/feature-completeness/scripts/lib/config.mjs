// Vocabulary of the extractor. Every list is data: override any key with --config <file.json>
// (arrays replace the default, they do not merge). Defaults are tuned on the BidChex backend but
// hold for any NestJS + TypeORM + class-validator codebase.
import { readJson } from './common.mjs';

export const DEFAULT_CONFIG = {
  // Route decorators.
  httpDecorators: ['Get', 'Post', 'Put', 'Patch', 'Delete', 'All', 'Options', 'Head'],
  // Authorization declarations. Kinds drive which matrix rows an item set gets.
  authz: {
    permission: ['RequirePermission', 'Roles', 'Permissions', 'RequirePermissions'],
    membership: ['RequireMembership'],
    inService: ['AuthorizedInService'],
    byGuard: ['AuthorizedByGuard'],
    selfOnly: ['SelfOnly'],
    anyAuthenticated: ['AnyAuthenticated'],
    platformAdmin: ['RequirePlatformAdmin', 'AdminOnly'],
    machine: ['MachineCaller'],
    webhook: ['SignedWebhook'],
    public: ['Public'],
  },
  // A class-level declaration of these kinds is ignored by the runtime resolver (handler only).
  handlerOnlyKinds: ['inService'],
  stepUpDecorators: ['RequireStepUp'],
  // Guards applied globally; a @UseGuards of one of these adds no extra matrix row.
  globalGuards: ['JwtAuthGuard', 'AuthGuard', 'ThrottlerGuard'],
  // Columns that scope a row to a tenant.
  tenantKeys: ['organizationId', 'vendorId', 'managementCompanyId', 'tenantId', 'associationId', 'hoaId'],
  // Where entities live (relative to the repo); every *.entity.ts under these is indexed.
  entityDirs: ['src'],
  // Encrypted-column registry (entity/property pairs); optional.
  encryptedRegistry: 'src/common/security/encrypted-columns.ts',
  // Property names that must never leave through a response DTO.
  secretFieldPattern: '(Ciphertext|Edk|EncryptedDataKey)$|^encrypted[A-Z]|^(pin|pinCode|password|passwordHash|secret|clientSecret|apiKey|accessToken|refreshToken|accountNumber|routingNumber|ssn|taxId|cvc|cvv)$',
  // In-service permission checks (BidChex: permissions by action name through the permission service).
  permissionReceiverPattern: '(permission|authoriz|access|policy|ability)',
  permissionMethodPattern: '^(check|assert|ensure|require|can|has|authorize|verify)\\w*',
  // Repository operations.
  repoRead: ['find', 'findOne', 'findOneBy', 'findBy', 'findOneOrFail', 'findOneByOrFail', 'findAndCount', 'findAndCountBy', 'count', 'countBy', 'exist', 'exists', 'existsBy', 'sum', 'average', 'minimum', 'maximum'],
  repoWrite: ['save', 'insert', 'update', 'delete', 'softDelete', 'remove', 'softRemove', 'upsert', 'increment', 'decrement', 'restore'],
  // Outgoing side effects: operation pattern + receiver pattern, or an AWS command class.
  effectOpPattern: '^(emit|emitAsync|publish|send|sendMessage|enqueue|notify\\w*|send\\w+|dispatch|track|create|update|cancel|capture|confirm|refund|del|charge|transfer|payout|post\\w*)$',
  effectReceiverPattern: '(event|emitter|sqs|sns|queue|bus|notification|notifier|mail|email|sms|twilio|stripe|ses|eventbridge|publisher|producer|webhook|ledger|lob|push)',
  effectCommandPattern: '^(SendMessage|SendMessageBatch|Publish|PublishBatch|SendEmail|SendRawEmail|SendTemplatedEmail|PutEvents|StartExecution|Invoke)Command$',
  // Classes/methods that receive external deliveries (redelivery is normal: idempotency candidates).
  deliveryClassPattern: '(Webhook|Consumer|MessageHandler|Listener|Subscriber|Processor)',
  deliveryMethodPattern: '^(handle\\w*|process\\w*|on[A-Z]\\w*|consume\\w*|receive\\w*)$',
  // Files whose behavior moves or records money: money-named conditions and refusals there are tier 1
  // (money math, tiers.md). Money alone never makes an item tier 0; a payment rail does (railPattern).
  moneyPathPattern: '(payment|payout|dues|billing|ledger|charge|refund|invoice|ach|stripe|fee|deposit|money|cents|bank|nacha|card|autopay|credit)',
  moneyFieldPattern: '(amount|cents|price|fee|total|balance|rate|percent|quantity)',
  // Payment rails (workspace CLAUDE.md, tiers.md Tier 0): which rail money moves on (Connect vs NACHA vs
  // platform billing). A condition, DTO field, enum, refusal or effect call that names one is tier 0.
  railPattern: '(cardPaymentsAvailable|PayDuesRail|paymentRail|ACH_STRIPE|stripeAccount|connectedAccount|connectAccount|on_behalf_of|onBehalfOf|transfer_data|nacha|bankDetails)',
  // Status fields whose writes are state transitions.
  statusFieldPattern: '^(status|state|stage|phase)$',
  // Test-side vocabulary for map-tests.
  integrationFilePattern: '(\\.integration\\.spec|\\.e2e-spec|\\.http\\.e2e|/test/|\\.int\\.spec)',
  // Real database or real HTTP stack. A bare `DataSource` is not enough: unit tests mock it.
  integrationTextPattern: '(TypeOrmModule\\.forRoot|new DataSource\\(|PostgreSqlContainer|Testcontainers|from \'supertest\'|getHttpServer\\(|LocalDb|TestDatabase|testDataSource)',
  otherTenantPattern: '(other|another|foreign|second|orgB|OrgB|ORG_B|vendorB|tenantB|B\\b|cross)',
};

export function loadConfig(file) {
  if (!file) return DEFAULT_CONFIG;
  const override = readJson(file);
  return { ...DEFAULT_CONFIG, ...override, authz: { ...DEFAULT_CONFIG.authz, ...(override.authz ?? {}) } };
}

/** Exception class to HTTP status, for matching HTTP tests to throw items. */
export const EXCEPTION_STATUS = {
  BadRequestException: 400,
  UnauthorizedException: 401,
  ForbiddenException: 403,
  NotFoundException: 404,
  MethodNotAllowedException: 405,
  NotAcceptableException: 406,
  ConflictException: 409,
  GoneException: 410,
  PayloadTooLargeException: 413,
  UnsupportedMediaTypeException: 415,
  UnprocessableEntityException: 422,
  InternalServerErrorException: 500,
  ServiceUnavailableException: 503,
};
