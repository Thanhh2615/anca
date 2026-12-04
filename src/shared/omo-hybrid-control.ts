import { z } from 'zod';

const identifier = z.string().min(1).max(240);
// Legacy DOM TimeoutError receipts used the numeric DOMException code 23.
const operationReasonSchema = z.preprocess(value => value === 23 ? 'transportTimeout' : value, z.string().max(2000)).optional();
const traceTokens = z.object({ input: z.number(), output: z.number(), reasoning: z.number().nullable(), cacheRead: z.number().nullable(), cacheWrite: z.number().nullable() }).nullable();
const tokenTotals = z.object({ input: z.number(), output: z.number() }).nullable();
export const hybridFlowTraceSchema = z.object({ flowID: identifier, inspectedAt: z.number(), requests: z.array(z.object({ requestID: identifier, sessionID: identifier, role: z.string(), runtime: z.literal('opencode'), requestedModel: z.string().nullable(), actualUpstream: z.null(), startedAt: z.number(), finishedAt: z.number(), result: z.string(), tokens: traceTokens, attribution: z.string(), usageSource: z.string(), billing: z.literal('unknown') })).max(100), childSessions: z.array(z.object({ sessionID: identifier, parentID: identifier, agent: z.string(), model: z.string().nullable(), startedAt: z.number(), finishedAt: z.number().nullable(), status: z.string(), tokens: traceTokens, attribution: z.string(), usageSource: z.string(), nestedChildrenCoverage: z.string() })).max(50), nativeAttempts: z.array(z.object({ attemptID: identifier, runID: z.string().nullable(), nativeSessionID: z.string().nullable(), model: z.string().nullable(), startedAt: z.number(), finishedAt: z.number().nullable(), status: z.string(), tokens: traceTokens, usageSource: z.string(), attribution: z.string(), actualUpstream: z.null() })).max(20), coverage: z.object({ parentMessagesComplete: z.boolean(), childListComplete: z.boolean(), overhead: z.string(), actualUpstream: z.string(), billing: z.string(), tokenSemantics: z.string() }), totals: z.object({ parent: tokenTotals, children: tokenTotals, native: tokenTotals, combined: z.null(), cost: z.null() }), notes: z.array(z.string()).max(10) });
export const hybridProjectChecksSchema = z.object({ flowID: identifier, directory: z.string().max(4096), scripts: z.array(z.object({ name: identifier, command: z.string().max(2000) })).max(10), notice: z.string(), evaluatorSource: z.string() });
export const hybridProjectCheckOperationSchema = z.object({ operationId: identifier, flowID: identifier, status: z.string(), startedAt: z.number(), finishedAt: z.number().optional(), reason: z.string().optional(), state: z.string().optional(), results: z.array(z.object({ name: identifier, passed: z.boolean(), exitCode: z.number().nullable(), reason: z.string().nullable().optional() })).max(3).optional() });
const storageScanSchema = z.object({ bytes: z.number().nonnegative(), files: z.number().int().nonnegative(), complete: z.boolean() });
export const hybridStorageSchema = z.object({ records: storageScanSchema, fixtures: storageScanSchema, recordQuotaBytes: z.number(), fixtureQuotaBytes: z.number(), retention: z.object({ summariesDays: z.number(), fixturesDays: z.number(), pinnedPreserved: z.boolean(), automaticCleanup: z.boolean() }), canAdmit: z.boolean(), nativeRawLogs: z.string() });
export const hybridTargetSchema = z.object({ scope: z.enum(['global', 'session']), sessionID: identifier.optional() }).strict();
export const hybridSelectionSchema = z.object({ model: identifier.optional(), backend: z.enum(['native', 'opencode']).optional(), effort: z.enum(['default', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional() }).strict();
export const hybridPolicySchema = z.object({ workerTimeoutSeconds: z.number().int().min(1).max(1800), maxCorrectionAttempts: z.number().int().min(0).max(10), criticalReviewMode: z.enum(['conditional', 'required']), exploreRoles: z.array(identifier).max(4), exploreOutputCharacters: z.number().int().min(200).max(8000) }).strict();
export const hybridPatchSchema = z.object({ routes: z.array(z.object({ role: identifier, action: z.enum(['set', 'reset']), selection: hybridSelectionSchema.optional() }).strict()).max(10).optional(), policy: hybridPolicySchema.partial().optional(), explore: z.object({ action: z.enum(['set', 'reset']), model: identifier.optional(), effort: identifier.optional(), steps: z.number().int().min(1).max(50).optional() }).strict().optional(), syncInitialOrchestrator: z.literal(true).optional() }).strict();
const routeSchema = z.object({ role: identifier, backend: z.enum(['native', 'opencode']), model: identifier, effort: identifier, source: z.enum(['default', 'global-saved', 'session-override']) }).strict();
export const hybridControlSnapshotSchema = z.object({ protocolVersion: z.literal(2), target: hybridTargetSchema, revision: identifier, routes: z.array(routeSchema).max(20), savedSelections: z.record(identifier, hybridSelectionSchema), policy: hybridPolicySchema, policyVersion: identifier, explore: z.object({ model: identifier.optional(), steps: z.number().optional() }).nullable(), capabilities: z.object({ roleWrite: z.boolean(), policyWrite: z.boolean(), exploreScope: z.literal('global'), exploreEffective: z.string(), currentSessionModelUnchanged: z.boolean() }), pendingRecovery: z.boolean(), applicability: z.string().max(2000) }).strict();
export const hybridPreviewSchema = z.object({ revision: identifier, previewHash: identifier, changes: z.array(z.object({ field: identifier, before: z.string().max(10000), after: z.string().max(10000) })).max(30), pendingReload: z.boolean(), applicability: z.string().max(2000) });
export const hybridApplySchema = z.object({ operationId: identifier, state: z.string().max(100), snapshot: hybridControlSnapshotSchema, pendingReload: z.boolean(), finishedAt: z.number() });
export const hybridModelCatalogSchema = z.object({ sessionID: identifier, discoveredAt: z.number(), models: z.array(z.object({ runtime: z.enum(['native', 'opencode']), ref: identifier, name: z.string().max(200), efforts: z.array(identifier).max(10), availability: z.string(), capabilitySource: z.string(), contextWindow: z.number().nullable() })).max(1500), nativeState: z.string(), openCodeState: z.string(), notes: z.array(z.string()).max(20) });
export const hybridConfigSnapshotSchema = z.object({ id: identifier, label: z.string().max(100), createdAt: z.number(), snapshot: hybridControlSnapshotSchema, provenance: z.object({ kind: z.literal('configuration-snapshot'), sourceHashes: z.record(z.string(), z.string()), platform: z.string(), architecture: z.string(), controllerVersion: z.string(), runtimeAccess: z.string(), actualUpstream: z.string(), comboDefinitions: z.string(), skillsPermissions: z.string(), baselineClass: z.string() }).optional() });
export const hybridOperationSchema = z.object({ operationId: identifier, kind: z.enum(['probe', 'evaluation']), status: z.string().max(100), startedAt: z.number(), finishedAt: z.number().optional(), elapsedMs: z.number().optional(), role: identifier.optional(), level: identifier.optional(), reason: operationReasonSchema, pinned: z.boolean().optional(), cancellationReason: z.string().optional(), usageCoverage: z.string().optional(), checks: z.array(z.object({ name: z.string(), passed: z.boolean() })).max(20).optional(), comparison: z.unknown().optional(), configSnapshot: hybridControlSnapshotSchema, ownedSessionIDs: z.array(identifier).max(30) });
export const hybridFlowSchema = z.object({ flowID: identifier, sessionID: identifier, state: z.string(), createdAt: z.number(), updatedAt: z.number(), policy: hybridPolicySchema, policyVersion: identifier, sequence: z.number(), artifactHash: z.string().optional(), phases: z.array(z.object({ role: identifier, model: identifier, effort: identifier, messageID: identifier, sessionID: identifier, time: z.number(), policyVersion: identifier, provenance: z.string(), usageCoverage: z.string() })).max(100).optional(), attempts: z.array(z.object({ attemptID: identifier, state: z.string(), workerModel: z.string().optional(), runID: z.string().optional(), elapsedMs: z.number().optional(), usage: z.unknown().optional() })).max(20), events: z.array(z.object({ sequence: z.number(), time: z.number(), type: z.string() })).max(500) });
export const hybridCommonInputSchema = z.object({ projectId: identifier, sessionId: identifier }).strict();
const configInput = { ...hybridCommonInputSchema.shape, target: hybridTargetSchema };
const jobInput = { ...configInput, operationId: identifier, role: identifier, expectedRevision: identifier, deadlineSeconds: z.number().int().min(10).max(600) };
export const hybridControlInputs = {
  controlInspect: z.object(configInput).strict(),
  preview: z.object({ ...configInput, expectedRevision: identifier, patch: hybridPatchSchema }).strict(),
  apply: z.object({ ...configInput, expectedRevision: identifier, patch: hybridPatchSchema, previewHash: identifier, operationId: identifier }).strict(),
  catalog: hybridCommonInputSchema.extend({ refresh: z.boolean().optional() }).strict(),
  saveSnapshot: z.object({ ...configInput, label: z.string().min(1).max(100) }).strict(),
  snapshots: hybridCommonInputSchema,
  restorePatch: z.object({ ...configInput, snapshotID: identifier }).strict(),
  startProbe: z.object({ ...jobInput, level: z.enum(['response', 'tools', 'task', 'flow']), taskID: z.enum(['N01', 'N02', 'N03', 'N04', 'N05', 'N06']).optional() }).strict(),
  startEvaluation: z.object({ ...jobInput, baselineID: identifier, candidateID: identifier, confirmBudget: z.literal(true) }).strict(),
  inspectOperation: hybridCommonInputSchema.extend({ operationId: identifier }).strict(),
  cancelOperation: hybridCommonInputSchema.extend({ operationId: identifier }).strict(),
  reconcileOperation: hybridCommonInputSchema.extend({ operationId: identifier }).strict(),
  operations: hybridCommonInputSchema.extend({ limit: z.number().int().min(1).max(50).optional(), before: z.number().optional() }).strict(),
  flows: hybridCommonInputSchema.extend({ limit: z.number().int().min(1).max(50).optional(), before: z.number().optional() }).strict(),
  humanDecision: hybridCommonInputSchema.extend({ flowID: identifier, action: z.enum(['accept', 'abandon']), reason: z.string().min(5).max(1000) }).strict(),
  storageInfo: hybridCommonInputSchema,
  pruneHistory: hybridCommonInputSchema,
  pinOperation: hybridCommonInputSchema.extend({ operationId: identifier, pinned: z.boolean() }).strict(),
  projectChecks: hybridCommonInputSchema.extend({ flowID: identifier }).strict(),
  startProjectChecks: hybridCommonInputSchema.extend({ flowID: identifier, operationId: identifier, expectedArtifactHash: identifier, scripts: z.array(identifier).min(1).max(3) }).strict(),
  inspectProjectChecks: hybridCommonInputSchema.extend({ operationId: identifier }).strict(),
  flowTrace: hybridCommonInputSchema.extend({ flowID: identifier }).strict(),
} as const;
export const hybridControlOutputs = { controlInspect: hybridControlSnapshotSchema, preview: hybridPreviewSchema, apply: hybridApplySchema, catalog: hybridModelCatalogSchema, saveSnapshot: hybridConfigSnapshotSchema, snapshots: z.array(hybridConfigSnapshotSchema).max(50), restorePatch: hybridPatchSchema, startProbe: hybridOperationSchema, startEvaluation: hybridOperationSchema, inspectOperation: hybridOperationSchema, cancelOperation: hybridOperationSchema, reconcileOperation: hybridOperationSchema, operations: z.array(hybridOperationSchema).max(50), flows: z.array(hybridFlowSchema).max(50), humanDecision: hybridFlowSchema, flowTrace: hybridFlowTraceSchema, projectChecks: hybridProjectChecksSchema, startProjectChecks: hybridProjectCheckOperationSchema, inspectProjectChecks: hybridProjectCheckOperationSchema, pinOperation: hybridOperationSchema, storageInfo: hybridStorageSchema, pruneHistory: z.object({ removedFixtures: z.number(), removedSummaries: z.number(), storage: hybridStorageSchema }) } as const;
export type HybridControlMethod = keyof typeof hybridControlInputs;
export type HybridControlInput<M extends HybridControlMethod> = z.infer<(typeof hybridControlInputs)[M]>;
export type HybridControlOutput<M extends HybridControlMethod> = z.infer<(typeof hybridControlOutputs)[M]>;
export type HybridControlSnapshot = z.infer<typeof hybridControlSnapshotSchema>;
export type HybridPatch = z.infer<typeof hybridPatchSchema>;
export type HybridPreview = z.infer<typeof hybridPreviewSchema>;
export type HybridOperation = z.infer<typeof hybridOperationSchema>;
export type HybridCatalog = z.infer<typeof hybridModelCatalogSchema>;
export type HybridSavedSnapshot = z.infer<typeof hybridConfigSnapshotSchema>;
export type HybridFlow = z.infer<typeof hybridFlowSchema>;

export type HybridStorage = z.infer<typeof hybridStorageSchema>;

export type HybridProjectChecks = z.infer<typeof hybridProjectChecksSchema>;
export type HybridProjectCheckOperation = z.infer<typeof hybridProjectCheckOperationSchema>;

export type HybridFlowTrace = z.infer<typeof hybridFlowTraceSchema>;
