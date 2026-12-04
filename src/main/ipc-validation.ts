import { hybridControlInputs } from '../shared/omo-hybrid-control';
import { ancaAiSourceSchema, ancaAiSaveConfigInputSchema, ancaAiCaseInputSchema, ancaAiRunInputSchema, ancaAiCaseIdSchema, ancaAiSelectionSchema } from '../shared/anca-ai';
import { z } from 'zod';
import { IPC_CHANNELS } from '../shared/ipc-events';
import { omoHybridSnapshotInputSchema } from '../shared/omo-hybrid';
import { quotaAutoRefreshIntervalSchema } from './quota-polling';
import { cockpitPageInputSchema } from '../shared/cockpit';
import { normalizeCardExpiry } from '../shared/card-expiry';
import { CARD_FUNDING_TYPES } from '../shared/types';

const accountId = z.number().int().positive();
const nullableText = z.string().max(20000).nullable().optional();
const dateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const optionalDate = z.preprocess((val) => (val === '' ? null : val), dateText.nullable().optional());
const quotaProvider = z.enum(['commandcode', 'opencode', 'codex', 'claude']);
const accountCheckStatus = z.enum(['ALIVE', 'DIE', 'UNKNOWN']);
const accountStatus = z.enum(['ACTIVE', 'HOLD', 'EXPIRED', 'DIE_SUB']);
const cardStatus = z.enum(['ACTIVE', 'BLOCKED', 'EXPIRED']);
const cardFundingType = z.enum(CARD_FUNDING_TYPES);
const cardExpiry = z.string().max(12).transform((value, context) => {
  const normalized = normalizeCardExpiry(value);
  if (normalized !== null) return normalized;
  context.addIssue({ code: 'custom', message: 'Card expiry must use MM/YY.' });
  return z.NEVER;
});

const chatgptCreate = z.object({
  original_email: z.email().max(254), password: z.string().max(20000).optional(),
  two_factor_secret: z.string().max(20000).optional(), trial_start_date: optionalDate,
  trial_end_date: optionalDate, plan: z.string().max(100).optional(), notes: z.string().max(20000).optional(),
}).strict();
const chatgptUpdate = z.object({
  password: nullableText, two_factor_secret: nullableText, trial_start_date: optionalDate,
  trial_end_date: optionalDate, status: accountStatus.optional(), plan: nullableText,
  no_phone_update: z.union([z.literal(0), z.literal(1)]).optional(), notes: nullableText,
  linked_card_id: accountId.nullable().optional(), check_status: accountCheckStatus.optional(),
  last_checked_at: nullableText,
}).strict();
const antigravityCreate = z.object({
  google_email: z.email().max(254), phone_masked: z.string().max(100).optional(),
  password: z.string().max(20000).optional(), two_factor_secret: z.string().max(20000).optional(),
  verification_status: z.string().min(1).max(100),
  quota_plan: z.string().min(1).max(100), trial_end_date: optionalDate, notes: z.string().max(20000).optional(),
}).strict();
const antigravityUpdate = z.object({
  phone_masked: nullableText, password: nullableText, two_factor_secret: nullableText,
  verification_status: z.string().min(1).max(100).optional(),
  quota_plan: z.string().min(1).max(100).optional(), trial_end_date: optionalDate,
  notes: nullableText, check_status: accountCheckStatus.optional(), last_checked_at: nullableText,
  is_used_for_chatgpt: z.union([z.literal(0), z.literal(1)]).optional(),
}).strict();
const cardCreate = z.object({
  alias: z.string().trim().min(1).max(200), bin_6: z.string().regex(/^\d{6}$/),
  card_last4: z.string().regex(/^\d{4}$/), bank_name: z.string().max(200).optional(),
  card_type: z.string().max(100).optional(), funding_type: cardFundingType.optional(), expiry_month_year: cardExpiry.optional(), notes: z.string().max(20000).optional(),
}).strict();
const cardUpdate = z.object({
  alias: z.string().trim().min(1).max(200).optional(), status: cardStatus.optional(),
  expiry_month_year: cardExpiry.nullable().optional(), notes: nullableText,
  funding_type: cardFundingType.nullable().optional(),
}).strict();
const quotaCreate = z.object({
  provider: quotaProvider, name: z.string().trim().min(1).max(200), apiKey: z.string().max(20000).optional(),
  cookie: z.string().max(200000).optional(), endpoint: z.string().max(2048).optional(),
  workspaceId: z.string().max(500).optional(), note: z.string().max(20000).optional(),
}).strict();
const quotaUpdate = z.object({
  provider: quotaProvider.optional(), name: z.string().trim().min(1).max(200).optional(),
  apiKey: z.string().max(20000).nullable().optional(), cookie: z.string().max(200000).nullable().optional(),
  endpoint: z.string().max(2048).nullable().optional(), workspaceId: z.string().max(500).nullable().optional(),
  note: nullableText,
}).strict();

const noArguments = z.tuple([]);
const positiveId = z.tuple([accountId]);
const optionalNullableProvider = z.tuple([quotaProvider.optional()]);
const chatgptFilter = z.object({
  search: z.string().max(500).optional(), status: z.enum(['ALL', 'ACTIVE', 'HOLD', 'EXPIRED', 'DIE_SUB']).optional(),
  isEmailChanged: z.boolean().optional(), archived: z.boolean().optional(),
}).strict().optional();
const antigravityFilter = z.object({
  search: z.string().max(500).optional(), verificationStatus: z.string().max(100).optional(),
  archived: z.boolean().optional(),
}).strict().optional();
const cardFilter = z.object({
  search: z.string().max(500).optional(), status: z.enum(['ALL', 'ACTIVE', 'BLOCKED', 'EXPIRED']).optional(),
}).strict().optional();

const cardUidSchema = z.string().trim().min(1).max(128);



const cardVaultStoreSecretSchema = z.object({
  cardId: accountId,
  cardUid: cardUidSchema,
  fullPan: z.string().min(12).max(64),
  secretNote: z.string().max(4000).nullable().optional(),
  credentialId: z.string().trim().min(1).max(256).optional(),
}).strict();

const cardVaultCreateWithSecretSchema = z.object({
  alias: z.string().trim().min(1).max(200),
  bin_6: z.string().regex(/^\d{6}$/),
  card_last4: z.string().regex(/^\d{4}$/),
  bank_name: z.string().max(200).optional(),
  card_type: z.string().max(100).optional(),
  funding_type: cardFundingType.optional(),
  expiry_month_year: cardExpiry.optional(),
  notes: z.string().max(20000).optional(),
  fullPan: z.string().max(64).optional(),
  secretNote: z.string().max(4000).nullable().optional(),
  credentialId: z.string().trim().min(1).max(256).optional(),
}).strict();

const cardVaultCardAuthSchema = z.object({
  cardId: accountId,
  cardUid: cardUidSchema,
  credentialId: z.string().trim().min(1).max(256).optional(),
}).strict();




const cardVaultEnrollPasskeySchema = z.object({
  label: z.string().trim().min(1).max(120),
  existingCredentialId: z.string().trim().min(1).max(256).optional(),
}).strict();

const cardVaultCreateRecoveryContainerSchema = z.object({
  recoveryPassphrase: z.string().min(1).max(512),
  targetFilePath: z.string().trim().max(4096).optional(),
  credentialId: z.string().trim().min(1).max(256).optional(),
}).strict();

const cardVaultVerifyRecoveryContainerSchema = z.object({
  filePath: z.string().trim().min(1).max(4096),
  recoveryPassphrase: z.string().min(1).max(512),
  recoveryKeyDisplay: z.string().trim().min(16).max(512),
}).strict();


const cardVaultRevokePasskeySchema = z.object({
  targetCredentialId: z.string().trim().min(1).max(256),
  authorizingCredentialId: z.string().trim().min(1).max(256).optional(),
}).strict();

const cardVaultRestoreFromContainerSchema = z.object({
  filePath: z.string().trim().min(1).max(4096).optional(),
  recoveryPassphrase: z.string().min(1).max(512),
  recoveryKeyDisplay: z.string().trim().min(16).max(512),
  enrollNewPasskeyLabel: z.string().trim().min(1).max(120).optional(),
}).strict();

const argumentSchemas: Record<string, z.ZodType> = {
  [IPC_CHANNELS.GET_CHATGPT_ACCOUNTS]: z.tuple([chatgptFilter]),
  [IPC_CHANNELS.CREATE_CHATGPT_BULK]: z.tuple([z.array(chatgptCreate).max(1000)]),
  [IPC_CHANNELS.UPDATE_CHATGPT]: z.tuple([accountId, chatgptUpdate]),
  [IPC_CHANNELS.DELETE_CHATGPT]: positiveId,
  [IPC_CHANNELS.ARCHIVE_CHATGPT]: positiveId,
  [IPC_CHANNELS.RESTORE_CHATGPT]: positiveId,
  [IPC_CHANNELS.CHANGE_EMAIL]: z.tuple([z.object({
    accountId, newEmail: z.email().max(254), notes: z.string().max(20000).optional(),
  }).strict()]),
  [IPC_CHANNELS.CHECK_CHATGPT_AUTO]: z.tuple([accountId, z.email().max(254)]),
  [IPC_CHANNELS.GET_2FA_TOKEN]: z.tuple([z.string().max(20000)]),
  [IPC_CHANNELS.GET_ANTIGRAVITY_ACCOUNTS]: z.tuple([antigravityFilter]),
  [IPC_CHANNELS.CREATE_ANTIGRAVITY]: z.tuple([antigravityCreate]),
  [IPC_CHANNELS.CREATE_ANTIGRAVITY_BULK]: z.tuple([z.array(antigravityCreate).max(1000)]),
  [IPC_CHANNELS.UPDATE_ANTIGRAVITY]: z.tuple([accountId, antigravityUpdate]),
  [IPC_CHANNELS.DELETE_ANTIGRAVITY]: positiveId,
  [IPC_CHANNELS.ARCHIVE_ANTIGRAVITY]: positiveId,
  [IPC_CHANNELS.RESTORE_ANTIGRAVITY]: positiveId,
  [IPC_CHANNELS.OPEN_ANTIGRAVITY_CHECK]: z.tuple([z.union([
    accountId,
    z.object({ id: accountId, google_email: z.email().max(254).optional(), auto: z.boolean().optional() }).strict(),
  ])]),
  [IPC_CHANNELS.CHECK_ANTIGRAVITY_AUTO]: z.tuple([accountId, z.email().max(254)]),
  [IPC_CHANNELS.SAVE_ANTIGRAVITY_CHECK_RESULT]: z.tuple([accountId, z.object({
    checkStatus: accountCheckStatus, verificationStatus: z.string().max(100).optional(),
    quotaPlan: z.string().max(100).optional(), notes: z.string().max(20000).optional(),
  }).strict()]),
  [IPC_CHANNELS.GET_CARDS]: z.tuple([cardFilter]),
  [IPC_CHANNELS.CREATE_CARD]: z.tuple([cardCreate]),
  [IPC_CHANNELS.UPDATE_CARD]: z.tuple([accountId, cardUpdate]),
  [IPC_CHANNELS.DELETE_CARD]: positiveId,
  [IPC_CHANNELS.RECOMMEND_CARD]: noArguments,
  [IPC_CHANNELS.CONFIRM_LINK_CARD]: z.tuple([z.object({ accountId, cardId: accountId }).strict()]),
  [IPC_CHANNELS.LOOKUP_BIN_ONLINE]: z.tuple([z.string().max(100)]),
  [IPC_CHANNELS.CARD_VAULT_GET_STATUS]: noArguments,
  [IPC_CHANNELS.CARD_VAULT_GET_PHONE_CONNECTION]: noArguments,
  [IPC_CHANNELS.CARD_VAULT_STORE_NUMBER]: z.tuple([cardVaultStoreSecretSchema]),
  [IPC_CHANNELS.CARD_VAULT_CREATE_WITH_SECRET]: z.tuple([cardVaultCreateWithSecretSchema]),
  [IPC_CHANNELS.CARD_VAULT_REVEAL_NUMBER]: z.tuple([cardVaultCardAuthSchema]),
  [IPC_CHANNELS.CARD_VAULT_COPY_NUMBER]: z.tuple([cardVaultCardAuthSchema]),
  [IPC_CHANNELS.CARD_VAULT_DELETE_PROTECTED_CARD]: z.tuple([cardVaultCardAuthSchema]),
  [IPC_CHANNELS.CARD_VAULT_CREATE_RECOVERY_CONTAINER]: z.tuple([cardVaultCreateRecoveryContainerSchema]),
  [IPC_CHANNELS.CARD_VAULT_VERIFY_RECOVERY_CONTAINER]: z.tuple([cardVaultVerifyRecoveryContainerSchema]),
  [IPC_CHANNELS.CARD_VAULT_RESTORE_FROM_CONTAINER]: z.tuple([cardVaultRestoreFromContainerSchema]),
  [IPC_CHANNELS.CARD_VAULT_BEGIN_PHONE_PAIRING]: noArguments,
  [IPC_CHANNELS.CARD_VAULT_GET_PHONE_PAIRING_STATUS]: z.tuple([z.string().optional()]),
  [IPC_CHANNELS.CARD_VAULT_CONFIRM_PHONE_CANDIDATE]: z.tuple([z.string().min(1)]),
  [IPC_CHANNELS.CARD_VAULT_CANCEL_PHONE_PAIRING]: noArguments,
  [IPC_CHANNELS.CARD_VAULT_CANCEL_APPROVAL]: z.tuple([z.string().min(1).max(128)]),
  [IPC_CHANNELS.GET_ACTIVITY_LOGS]: z.tuple([z.number().int().min(1).max(1000).optional()]),
  [IPC_CHANNELS.CLEAR_ACTIVITY_LOGS]: noArguments,
  [IPC_CHANNELS.GET_DASHBOARD_SUMMARY]: noArguments,
  [IPC_CHANNELS.GET_EXPIRING_ACCOUNTS]: noArguments,
  [IPC_CHANNELS.APP_EXPORT_DATA]: noArguments,
  [IPC_CHANNELS.APP_IMPORT_DATA]: noArguments,
  [IPC_CHANNELS.APP_SYNC_OMNIROUTE]: z.tuple([z.string().max(4096).optional()]),
  [IPC_CHANNELS.APP_SYNC_ACCOUNT_SOURCES]: noArguments,
  [IPC_CHANNELS.APP_OPEN_COCKPIT]: noArguments,
  [IPC_CHANNELS.COCKPIT_GET_CONTROL_SNAPSHOT]: z.tuple([cockpitPageInputSchema.default({ offset: 0, limit: 20, search: '' })]),
  [IPC_CHANNELS.PI_WORKERS_GET_DASHBOARD]: z.tuple([z.object({ limit: z.number().int().min(1).max(50).optional() }).strict().optional()]),
  [IPC_CHANNELS.ANCA_AI_INSPECT]: z.tuple([ancaAiSourceSchema.optional()]),
  [IPC_CHANNELS.ANCA_AI_SAVE_CONFIG]: z.tuple([ancaAiSaveConfigInputSchema]),
  [IPC_CHANNELS.ANCA_AI_PROBE]: z.union([noArguments, z.tuple([ancaAiSelectionSchema.optional()])]),
  [IPC_CHANNELS.MODEL_TRIALS_LIST]: noArguments,
  [IPC_CHANNELS.MODEL_TRIALS_CREATE]: z.tuple([ancaAiCaseInputSchema]),
  [IPC_CHANNELS.MODEL_TRIALS_GET]: z.tuple([ancaAiCaseIdSchema]),
  [IPC_CHANNELS.MODEL_TRIALS_RUN]: z.tuple([ancaAiRunInputSchema]),
  [IPC_CHANNELS.MODEL_TRIALS_COMPARE]: z.tuple([ancaAiCaseIdSchema]),
  [IPC_CHANNELS.PI_WORKERS_SAVE_CONFIG]: z.tuple([z.object({
    version: z.literal(1), revision: z.number().int().min(0), roles: z.object({
      coder: z.object({ model: z.string().trim().min(1).max(240), thinking: z.enum(['low', 'medium', 'high']) }).strict(),
      debugger: z.object({ model: z.string().trim().min(1).max(240), thinking: z.enum(['low', 'medium', 'high']) }).strict(),
      explorer: z.object({ model: z.string().trim().min(1).max(240), thinking: z.enum(['low', 'medium', 'high']) }).strict(),
    }).strict(),
  }).strict()]),
  [IPC_CHANNELS.PI_WORKERS_GET_RUN]: z.tuple([z.uuid()]),
  [IPC_CHANNELS.COCKPIT_REQUEST_REFRESH]: noArguments,
  [IPC_CHANNELS.COCKPIT_SYNC_EXPIRY]: noArguments,
  [IPC_CHANNELS.APP_CHECK_ALL_OMNIROUTE]: z.tuple([z.enum(['all', 'antigravity', 'chatgpt']).optional()]),
  [IPC_CHANNELS.APP_MINIMIZE_TO_TRAY]: noArguments,
  [IPC_CHANNELS.APP_GET_VERSION]: noArguments,
  [IPC_CHANNELS.APP_CHECK_NOTIFICATIONS]: noArguments,
  [IPC_CHANNELS.APP_SET_POLLING]: z.tuple([z.boolean()]),
  [IPC_CHANNELS.APP_GET_POLLING_STATE]: noArguments,
  [IPC_CHANNELS.OMNIROUTE_GET_RECENT_CALLS]: noArguments,
  [IPC_CHANNELS.OMNIROUTE_GET_SERVER_LOGS]: noArguments,
  [IPC_CHANNELS.OMNIROUTE_START]: noArguments,
  [IPC_CHANNELS.OMNIROUTE_GET_STARTUP_STATUS]: noArguments,
  [IPC_CHANNELS.OMNIROUTE_GET_MODEL_CATALOG]: noArguments,
  [IPC_CHANNELS.OMO_HYBRID_CONTROL_INSPECT]: z.tuple([hybridControlInputs.controlInspect]),
  [IPC_CHANNELS.OMO_HYBRID_PREVIEW]: z.tuple([hybridControlInputs.preview]),
  [IPC_CHANNELS.OMO_HYBRID_APPLY]: z.tuple([hybridControlInputs.apply]),
  [IPC_CHANNELS.OMO_HYBRID_CATALOG]: z.tuple([hybridControlInputs.catalog]),
  [IPC_CHANNELS.OMO_HYBRID_SAVE_SNAPSHOT]: z.tuple([hybridControlInputs.saveSnapshot]),
  [IPC_CHANNELS.OMO_HYBRID_SNAPSHOTS]: z.tuple([hybridControlInputs.snapshots]),
  [IPC_CHANNELS.OMO_HYBRID_RESTORE_PATCH]: z.tuple([hybridControlInputs.restorePatch]),
  [IPC_CHANNELS.OMO_HYBRID_START_PROBE]: z.tuple([hybridControlInputs.startProbe]),
  [IPC_CHANNELS.OMO_HYBRID_START_EVALUATION]: z.tuple([hybridControlInputs.startEvaluation]),
  [IPC_CHANNELS.OMO_HYBRID_INSPECT_OPERATION]: z.tuple([hybridControlInputs.inspectOperation]),
  [IPC_CHANNELS.OMO_HYBRID_CANCEL_OPERATION]: z.tuple([hybridControlInputs.cancelOperation]),
  [IPC_CHANNELS.OMO_HYBRID_OPERATIONS]: z.tuple([hybridControlInputs.operations]),
  [IPC_CHANNELS.OMO_HYBRID_FLOWS]: z.tuple([hybridControlInputs.flows]),
  [IPC_CHANNELS.OMO_HYBRID_HUMAN_DECISION]: z.tuple([hybridControlInputs.humanDecision]),
  [IPC_CHANNELS.OMO_HYBRID_RECONCILE_OPERATION]: z.tuple([hybridControlInputs.reconcileOperation]),
  [IPC_CHANNELS.OMO_HYBRID_STORAGE_INFO]: z.tuple([hybridControlInputs.storageInfo]),
  [IPC_CHANNELS.OMO_HYBRID_PRUNE_HISTORY]: z.tuple([hybridControlInputs.pruneHistory]),
  [IPC_CHANNELS.OMO_HYBRID_PIN_OPERATION]: z.tuple([hybridControlInputs.pinOperation]),
  [IPC_CHANNELS.OMO_HYBRID_PROJECT_CHECKS]: z.tuple([hybridControlInputs.projectChecks]),
  [IPC_CHANNELS.OMO_HYBRID_START_PROJECT_CHECKS]: z.tuple([hybridControlInputs.startProjectChecks]),
  [IPC_CHANNELS.OMO_HYBRID_INSPECT_PROJECT_CHECKS]: z.tuple([hybridControlInputs.inspectProjectChecks]),
  [IPC_CHANNELS.OMO_HYBRID_FLOW_TRACE]: z.tuple([hybridControlInputs.flowTrace]),
  [IPC_CHANNELS.OMO_HYBRID_GET_SNAPSHOT]: z.tuple([omoHybridSnapshotInputSchema]),
  [IPC_CHANNELS.QUOTA_GET_ACCOUNTS]: optionalNullableProvider,
  [IPC_CHANNELS.QUOTA_CREATE_ACCOUNT]: z.tuple([quotaCreate]),
  [IPC_CHANNELS.QUOTA_UPDATE_ACCOUNT]: z.tuple([z.object({ id: accountId, input: quotaUpdate }).strict()]),
  [IPC_CHANNELS.QUOTA_DELETE_ACCOUNT]: positiveId,
  [IPC_CHANNELS.QUOTA_CHECK_ACCOUNT]: positiveId,
  [IPC_CHANNELS.QUOTA_CHECK_ALL]: optionalNullableProvider,
  [IPC_CHANNELS.QUOTA_GET_AUTO_REFRESH]: z.tuple([quotaAutoRefreshIntervalSchema.optional()]),
  [IPC_CHANNELS.QUOTA_SET_AUTO_REFRESH]: z.tuple([quotaAutoRefreshIntervalSchema]),
  [IPC_CHANNELS.QUOTA_SYNC_CODEX]: noArguments,
  [IPC_CHANNELS.QUOTA_GET_TOKEN_STATS]: noArguments,
  [IPC_CHANNELS.QUOTA_BROWSER_PAIR]: z.tuple([accountId, z.email().max(254)]),
  [IPC_CHANNELS.QUOTA_BROWSER_STATE]: positiveId,
  [IPC_CHANNELS.QUOTA_BROWSER_DISCONNECT]: positiveId,
  [IPC_CHANNELS.QUOTA_BROWSER_OPEN_EXTENSION]: noArguments,
  [IPC_CHANNELS.QUOTA_LOGIN_CLAUDE]: z.union([
    noArguments,
    z.tuple([z.object({ emailHint: z.string().max(254).optional(), accountId: accountId.optional() }).strict().optional()]),
  ]),
  [IPC_CHANNELS.QUOTA_IMPORT_CLAUDE_SESSION]: z.union([
    z.tuple([z.string().min(1).max(200000)]),
    z.tuple([
      z.string().min(1).max(200000),
      z.object({
        emailHint: z.string().max(254).optional(),
        accountId: accountId.optional(),
        nameHint: z.string().max(254).optional(),
      }).strict().optional(),
    ]),
  ]),
  [IPC_CHANNELS.QUOTA_SYNC_CLAUDE2API]: noArguments,
  [IPC_CHANNELS.WINDOW_MINIMIZE]: noArguments,
  [IPC_CHANNELS.WINDOW_MAXIMIZE_TOGGLE]: noArguments,
  [IPC_CHANNELS.WINDOW_CLOSE]: noArguments,
  [IPC_CHANNELS.WINDOW_IS_MAXIMIZED]: noArguments,
};

export function parseIpcArguments(channel: string, args: unknown[]): unknown[] {
  const schema = argumentSchemas[channel];
  if (!schema) throw new Error(`No IPC input schema registered for channel: ${channel}`);
  return schema.parse(args) as unknown[];
}

export function validateIpcArguments(channel: string, args: unknown[]): void {
  parseIpcArguments(channel, args);
}

