import {
  pgTable,
  text,
  timestamp,
  pgEnum,
  uuid,
  integer,
  doublePrecision,
  boolean,
  jsonb,
  index,
  unique,
  uniqueIndex,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Every timestamp is stored with a time zone.
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

const quotedList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

// Upper bound, in characters, for each of a step type version's html, css and js.
export const MAX_STEP_CODE_LENGTH = 100_000;

// What a step type's code may ask the app to do for it. Text + CHECK: the list will grow.
export const STEP_PERMISSIONS = ['microphone'] as const;
export type StepPermission = (typeof STEP_PERMISSIONS)[number];

// Enums
export const reviewRatingEnum = pgEnum('review_rating', [
  'AGAIN',
  'HARD',
  'GOOD',
  'EASY',
]);

export const schedulerTypeEnum = pgEnum('scheduler_type', ['SM2', 'FSRS']);

export const fsrsStateEnum = pgEnum('fsrs_state', [
  'NEW',
  'LEARNING',
  'REVIEW',
  'RELEARNING',
]);

export const stepOutcomeEnum = pgEnum('step_outcome', [
  'PASSED',
  'FAILED',
  'SKIPPED',
]);

// Tables
export const users = pgTable('users', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuid_generate_v7()`),
  name: text('name'),
  email: text('email').notNull().unique(),
  // Set only by the api's own sign-in (POST /auth/register). A user who signs
  // up through Better Auth keeps the password in account.password instead.
  passwordHash: text('password_hash'),
  // Better Auth's user fields. It shares this table, so its users are rows here.
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  createdAt: timestamptz('created_at').defaultNow().notNull(),
  updatedAt: timestamptz('updated_at').defaultNow().notNull(),
});

export const decks = pgTable(
  'decks',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    description: text('description'),
    newCardsPerDay: integer('new_cards_per_day').notNull(),
    reviewCardsPerDay: integer('review_cards_per_day').notNull(),
    suspendNewCards: boolean('suspend_new_cards').notNull().default(false),
    fsrsRequestRetention: doublePrecision('fsrs_request_retention')
      .notNull()
      .default(0.9),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
    // Soft delete: set when the deck is deleted. Its cards get the same value.
    deletedAt: timestamptz('deleted_at'),
  },
  (table) => [index('decks_user_id_idx').on(table.userId)],
);

// A saved recipe for a card. Built-in templates have no owner.
export const cardTemplates = pgTable(
  'card_templates',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    userId: uuid('user_id').references(() => users.id),
    name: text('name').notNull(),
    // Ordered list of the steps a new card starts with.
    stepDefinitions: jsonb('step_definitions')
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('card_templates_user_id_idx').on(table.userId),
    check(
      'card_templates_step_definitions_is_array',
      sql`jsonb_typeof(${table.stepDefinitions}) = 'array'`,
    ),
  ],
);

export const cards = pgTable(
  'cards',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => decks.id),
    // Empty when the card was built by hand rather than from a template.
    templateId: uuid('template_id').references(() => cardTemplates.id),

    // Shared scheduling timestamps (used by BOTH schedulers)
    lastReviewedAt: timestamptz('last_reviewed_at'),
    nextReviewAt: timestamptz('next_review_at'),

    // -----------------------
    // SM-2 scheduling state
    // -----------------------
    intervalDays: integer('interval_days').notNull().default(0), // I
    easeFactor: doublePrecision('ease_factor').notNull().default(2.5), // EF
    repetition: integer('repetition').notNull().default(0), // n (consecutive successes)
    quality: integer('quality'), // q (0..5)
    // Keep for UI convenience (maps to quality)
    lastRating: reviewRatingEnum('last_rating'),

    // -----------------------
    // FSRS scheduling state
    // -----------------------
    fsrsStability: doublePrecision('fsrs_stability').notNull().default(0), // S (days); 0 = uninitialized/new
    fsrsDifficulty: doublePrecision('fsrs_difficulty').notNull().default(0), // D; 0 = uninitialized/new
    fsrsState: fsrsStateEnum('fsrs_state').notNull().default('NEW'), // card learning state
    fsrsStep: integer('fsrs_step').notNull().default(0), // current step index in (re)learning
    fsrsLapses: integer('fsrs_lapses').notNull().default(0), // times forgotten/failed

    // Optional: track which scheduler last wrote nextReviewAt for debugging/migration
    scheduler: schedulerTypeEnum('scheduler').notNull().default('FSRS'),

    // Optional analytics (lifetime count)
    reviewCount: integer('review_count').notNull().default(0),

    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
    // Soft delete: set when the card is deleted. The row, its steps and its
    // review history stay, so the card can be restored.
    deletedAt: timestamptz('deleted_at'),
  },
  (table) => [
    // Foreign key index. Covers every row, deleted ones included, so that
    // removing a deck for good can find its cards.
    index('cards_deck_id_idx').on(table.deckId),
    // Serves "due cards in this deck" and deck listings. Partial: soft-deleted
    // cards are never read by those queries, so they are left out of the index.
    index('cards_live_deck_id_next_review_at_idx')
      .on(table.deckId, table.nextReviewAt)
      .where(sql`${table.deletedAt} is null`),
    index('cards_user_id_idx').on(table.userId),
    index('cards_template_id_idx').on(table.templateId),
  ],
);

// The index that makes a user's step type names unique; the api reads the
// name from a failed insert to tell that failure from any other.
export const STEP_TYPES_OWNER_NAME_UNIQUE = 'step_types_owner_name_unique';

// What kind of thing a step is: who owns it and what it is for. Built-in types
// have no owner and every user can use them.
// Its code lives in step_type_versions; the current version is the highest one.
export const stepTypes = pgTable(
  'step_types',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    // Empty for a built-in type.
    userId: uuid('user_id').references(() => users.id),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('step_types_user_id_idx').on(table.userId),
    // Built-in types are found by name, so a name is used once among them.
    uniqueIndex('step_types_built_in_name_unique')
      .on(table.name)
      .where(sql`${table.userId} is null`),
    // A user's own types are found by name too, so a name is used once per
    // owner. lower(): "Cloze" and "cloze" are one name to a person and to an
    // AI. A user may still name a type like a built-in one.
    uniqueIndex(STEP_TYPES_OWNER_NAME_UNIQUE)
      .on(table.userId, sql`lower(${table.name})`)
      .where(sql`${table.userId} is not null`),
  ],
);

// One saved copy of a step type's code. A step stays on the version it was
// given. A row is edited in place only for a change that does not break the
// steps using it, such as a bug fix; anything else is a new row.
export const stepTypeVersions = pgTable(
  'step_type_versions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    stepTypeId: uuid('step_type_id')
      .notNull()
      .references(() => stepTypes.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    html: text('html').notNull().default(''),
    css: text('css').notNull().default(''),
    // Defines render({ data, seed, root, step, mode }), which draws the step.
    // The app always passes a mode: 'review' asks, and the user answers;
    // 'context' shows the step with its answer and nothing to do. The step's
    // code treats any other mode as 'context'.
    js: text('js').notNull().default(''),
    // JSON Schema describing the data each step must supply in steps.data.
    fieldSchema: jsonb('field_schema')
      .notNull()
      .default(sql`'{}'::jsonb`),
    // The app services this code may call, for example the microphone.
    permissions: text('permissions')
      .array()
      .$type<StepPermission[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Example data for previewing and checking the code without a real step.
    sampleData: jsonb('sample_data')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    unique('step_type_versions_step_type_id_version_unique').on(
      table.stepTypeId,
      table.version,
    ),
    check('step_type_versions_version_positive', sql`${table.version} >= 1`),
    check(
      'step_type_versions_html_length',
      sql`length(${table.html}) <= ${sql.raw(String(MAX_STEP_CODE_LENGTH))}`,
    ),
    check(
      'step_type_versions_css_length',
      sql`length(${table.css}) <= ${sql.raw(String(MAX_STEP_CODE_LENGTH))}`,
    ),
    check(
      'step_type_versions_js_length',
      sql`length(${table.js}) <= ${sql.raw(String(MAX_STEP_CODE_LENGTH))}`,
    ),
    check(
      'step_type_versions_field_schema_is_object',
      sql`jsonb_typeof(${table.fieldSchema}) = 'object'`,
    ),
    check(
      'step_type_versions_permissions_valid',
      sql`${table.permissions} <@ array[${quotedList(STEP_PERMISSIONS)}]::text[]`,
    ),
    check(
      'step_type_versions_sample_data_is_object',
      sql`jsonb_typeof(${table.sampleData}) = 'object'`,
    ),
  ],
);

// The ordered parts of a card. Each step is drawn by one version of a step type.
export const steps = pgTable(
  'steps',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    cardId: uuid('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    // 1-based order within the card.
    position: integer('position').notNull(),
    // The exact version of the code that draws the step.
    stepTypeVersionId: uuid('step_type_version_id').notNull(),
    label: text('label').notNull(),
    // What this step shows, in the shape its type's field_schema describes.
    data: jsonb('data').notNull(),

    // The step's own schedule. Each step is remembered on its own, so each
    // has its own date; a card's next_review_at is the soonest of its steps'.
    // Empty dates mean the step has never been reviewed.
    lastReviewedAt: timestamptz('last_reviewed_at'),
    nextReviewAt: timestamptz('next_review_at'),
    lastRating: reviewRatingEnum('last_rating'),
    fsrsStability: doublePrecision('fsrs_stability').notNull().default(0), // S (days); 0 = new
    fsrsDifficulty: doublePrecision('fsrs_difficulty').notNull().default(0), // D; 0 = new
    fsrsState: fsrsStateEnum('fsrs_state').notNull().default('NEW'),
    fsrsStep: integer('fsrs_step').notNull().default(0), // index in (re)learning
    fsrsLapses: integer('fsrs_lapses').notNull().default(0), // times forgotten
    reviewCount: integer('review_count').notNull().default(0),

    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (table) => [
    // The migration declares this DEFERRABLE INITIALLY DEFERRED so that steps
    // can swap positions inside one transaction. Drizzle cannot express that.
    unique('steps_card_id_position_unique').on(table.cardId, table.position),
    // Named explicitly: the generated name exceeds Postgres's 63-character limit.
    // A version that any step uses cannot be deleted.
    foreignKey({
      name: 'steps_step_type_version_id_fk',
      columns: [table.stepTypeVersionId],
      foreignColumns: [stepTypeVersions.id],
    }).onDelete('restrict'),
    index('steps_step_type_version_id_idx').on(table.stepTypeVersionId),
    check('steps_position_positive', sql`${table.position} >= 1`),
    check('steps_data_is_object', sql`jsonb_typeof(${table.data}) = 'object'`),
  ],
);

export const reviewLogs = pgTable(
  'review_logs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    cardId: uuid('card_id')
      .notNull()
      .references(() => cards.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),

    // The card's result for this review: the lowest rating among the steps
    // that were rated.
    rating: reviewRatingEnum('rating').notNull(),

    // The card's own schedule before the review, from when a card had one
    // schedule. Empty on reviews made since each step has its own.
    state: fsrsStateEnum('state'),
    dueAt: timestamptz('due_at'),
    stability: doublePrecision('stability'),
    difficulty: doublePrecision('difficulty'),
    elapsedDays: integer('elapsed_days'),
    lastElapsedDays: integer('last_elapsed_days'),
    scheduledDays: integer('scheduled_days'),
    learningStep: integer('learning_step'),

    // When this review happened
    reviewedAt: timestamptz('reviewed_at').notNull(),

    // The number every step's render was given in this review, so anything it
    // randomised can be shown again the same way. Empty for reviews recorded
    // before seeds existed.
    seed: integer('seed'),

    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('review_logs_card_id_idx').on(table.cardId),
    index('review_logs_user_id_idx').on(table.userId),
  ],
);

// How each step that was asked went in one review. The card's rating in
// review_logs is the lowest rating among them.
export const reviewStepResults = pgTable(
  'review_step_results',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    reviewLogId: uuid('review_log_id')
      .notNull()
      .references(() => reviewLogs.id, { onDelete: 'cascade' }),
    stepId: uuid('step_id')
      .notNull()
      .references(() => steps.id, { onDelete: 'cascade' }),
    // SKIPPED means the step was not shown, so it must not count as a pass.
    outcome: stepOutcomeEnum('outcome').notNull(),
    // The rating the user chose for this step. Empty when the step was skipped,
    // and on results recorded before steps were rated one by one.
    rating: reviewRatingEnum('rating'),
    // What the step's code reported, from 0 (wrong) to 1 (right). Only a
    // suggestion for the rating; empty when the code reported nothing.
    score: doublePrecision('score'),

    // The step's own schedule as it was before this review, column for column
    // as on steps. It is what an undo puts back, and what lets the scheduler
    // be tuned from history later. Empty on results recorded before steps had
    // schedules; a result recorded since always has before_fsrs_state.
    beforeLastReviewedAt: timestamptz('before_last_reviewed_at'),
    beforeNextReviewAt: timestamptz('before_next_review_at'),
    beforeLastRating: reviewRatingEnum('before_last_rating'),
    beforeFsrsStability: doublePrecision('before_fsrs_stability'),
    beforeFsrsDifficulty: doublePrecision('before_fsrs_difficulty'),
    beforeFsrsState: fsrsStateEnum('before_fsrs_state'),
    beforeFsrsStep: integer('before_fsrs_step'),
    beforeFsrsLapses: integer('before_fsrs_lapses'),
    beforeReviewCount: integer('before_review_count'),

    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    unique('review_step_results_review_log_id_step_id_unique').on(
      table.reviewLogId,
      table.stepId,
    ),
    index('review_step_results_step_id_created_at_idx').on(
      table.stepId,
      table.createdAt,
    ),
    check(
      'review_step_results_score_in_range',
      sql`${table.score} between 0 and 1`,
    ),
  ],
);

// Upper bound, in characters, for the key a client sends to mark a retry.
export const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

// A save that was sent with a key, so that sending it again answers with the
// first result instead of saving twice. The row is written in the same
// transaction as the save: it exists only if the save happened.
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuid_generate_v7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    // Chosen by the client, and its own to reuse: a key is unique per user.
    key: text('key').notNull(),
    // SHA-256 of the request, so the same key with another request is refused.
    requestHash: text('request_hash').notNull(),
    // What the save answered, to answer a retry with.
    response: jsonb('response').notNull(),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    // Also serves lookups by user_id, its first column.
    unique('idempotency_keys_user_id_key_unique').on(table.userId, table.key),
    check(
      'idempotency_keys_key_length',
      sql`length(${table.key}) between 1 and ${sql.raw(String(MAX_IDEMPOTENCY_KEY_LENGTH))}`,
    ),
    check(
      'idempotency_keys_response_is_object',
      sql`jsonb_typeof(${table.response}) = 'object'`,
    ),
  ],
);

// Sign-in through Better Auth (a proof of concept for MCP sign-in): its sessions,
// passwords, signing keys and the OAuth server that MCP clients sign in with.
// The columns are Better Auth 1.7.30's; ids, timestamps and indexes follow this
// file's conventions. Rows here are system records, so they have no deleted_at.
const authId = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuid_generate_v7()`);

export const session = pgTable(
  'session',
  {
    id: authId(),
    expiresAt: timestamptz('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_user_id_idx').on(table.userId)],
);

// One row per way a user signs in. For email and password, `password` holds
// the hash and `provider_id` is 'credential'.
export const account = pgTable(
  'account',
  {
    id: authId(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamptz('access_token_expires_at'),
    refreshTokenExpiresAt: timestamptz('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (table) => [index('account_user_id_idx').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: authId(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

// Keys that sign the access tokens MCP clients send.
export const jwks = pgTable('jwks', {
  id: authId(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  createdAt: timestamptz('created_at').notNull(),
  expiresAt: timestamptz('expires_at'),
  alg: text('alg'),
  crv: text('crv'),
});

// An app that signs users in through us, such as Claude. Most arrive through a
// Client ID Metadata Document, so client_id is often that document's URL.
export const oauthClient = pgTable(
  'oauth_client',
  {
    id: authId(),
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: boolean('disabled').default(false),
    skipConsent: boolean('skip_consent'),
    enableEndSession: boolean('enable_end_session'),
    subjectType: text('subject_type'),
    scopes: text('scopes').array(),
    clientCredentialsScopes: text('client_credentials_scopes').array(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at'),
    updatedAt: timestamptz('updated_at'),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts').array(),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').array().notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: boolean(
      'backchannel_logout_session_required',
    ),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types').array(),
    responseTypes: text('response_types').array(),
    requirePKCE: boolean('require_pkce'),
    dpopBoundAccessTokens: boolean('dpop_bound_access_tokens').default(false),
    referenceId: text('reference_id'),
    metadata: jsonb('metadata'),
  },
  (table) => [index('oauth_client_user_id_idx').on(table.userId)],
);

// What tokens can be issued for: here, the api's /mcp address.
export const oauthResource = pgTable('oauth_resource', {
  id: authId(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean(
    'dpop_bound_access_tokens_required',
  ).default(false),
  disabled: boolean('disabled').default(false),
  createdAt: timestamptz('created_at'),
  updatedAt: timestamptz('updated_at'),
  policyVersion: integer('policy_version').default(1),
  metadata: jsonb('metadata'),
});

export const oauthClientResource = pgTable(
  'oauth_client_resource',
  {
    id: authId(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: timestamptz('created_at'),
  },
  (table) => [
    index('oauth_client_resource_client_id_idx').on(table.clientId),
    index('oauth_client_resource_resource_id_idx').on(table.resourceId),
  ],
);

export const oauthRefreshToken = pgTable(
  'oauth_refresh_token',
  {
    id: authId(),
    token: text('token').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').references(() => session.id, {
      onDelete: 'set null',
    }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    expiresAt: timestamptz('expires_at'),
    createdAt: timestamptz('created_at'),
    revoked: timestamptz('revoked'),
    rotatedAt: timestamptz('rotated_at'),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: timestamptz('rotation_replay_expires_at'),
    authTime: timestamptz('auth_time'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (table) => [
    index('oauth_refresh_token_client_id_idx').on(table.clientId),
    index('oauth_refresh_token_session_id_idx').on(table.sessionId),
    index('oauth_refresh_token_user_id_idx').on(table.userId),
    index('oauth_refresh_token_authorization_code_id_idx').on(
      table.authorizationCodeId,
    ),
  ],
);

export const oauthAccessToken = pgTable(
  'oauth_access_token',
  {
    id: authId(),
    token: text('token').unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').references(() => session.id, {
      onDelete: 'set null',
    }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    refreshId: uuid('refresh_id').references(() => oauthRefreshToken.id, {
      onDelete: 'cascade',
    }),
    expiresAt: timestamptz('expires_at'),
    createdAt: timestamptz('created_at'),
    revoked: timestamptz('revoked'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (table) => [
    index('oauth_access_token_client_id_idx').on(table.clientId),
    index('oauth_access_token_session_id_idx').on(table.sessionId),
    index('oauth_access_token_user_id_idx').on(table.userId),
    index('oauth_access_token_authorization_code_id_idx').on(
      table.authorizationCodeId,
    ),
    index('oauth_access_token_refresh_id_idx').on(table.refreshId),
  ],
);

// What a user allowed a client to do, so they are asked once.
export const oauthConsent = pgTable(
  'oauth_consent',
  {
    id: authId(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: timestamptz('created_at'),
    updatedAt: timestamptz('updated_at'),
  },
  (table) => [
    index('oauth_consent_client_id_idx').on(table.clientId),
    index('oauth_consent_user_id_idx').on(table.userId),
  ],
);

// Client assertions already used, so one cannot be replayed.
export const oauthClientAssertion = pgTable('oauth_client_assertion', {
  id: authId(),
  expiresAt: timestamptz('expires_at').notNull(),
});
