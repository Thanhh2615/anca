import { z } from 'zod';

export const ancaAiSourceSchema = z.enum(['cockpit', 'omniroute']);
export const ancaAiThinkingSchema = z.enum(['low', 'medium', 'high']);
export const ancaAiModelSchema = z.object({ id: z.string().min(1).max(500), name: z.string().min(1).max(500) });
export const ancaAiConfigSchema = z.object({ version: z.literal(1), revision: z.number().int().nonnegative(), source: ancaAiSourceSchema, model: z.string().min(1).max(500), thinking: ancaAiThinkingSchema }).strict();
export const ancaAiSaveConfigInputSchema = z.object({ revision: z.number().int().nonnegative(), source: ancaAiSourceSchema, model: z.string().min(1).max(500), thinking: ancaAiThinkingSchema }).strict();
export const ancaAiSelectionSchema = ancaAiConfigSchema.pick({ source: true, model: true, thinking: true }).strict();
export const ancaAiCaseInputSchema = z.object({ title: z.string().trim().min(1).max(160), task: z.string().trim().min(1).max(12000), context: z.string().max(60000), criteria: z.string().max(6000) }).strict();
export const ancaAiRunInputSchema = z.object({ caseId: z.string().uuid(), source: ancaAiSourceSchema, model: z.string().min(1).max(500), thinking: ancaAiThinkingSchema }).strict();
export const ancaAiCaseIdSchema = z.string().uuid();
export const ancaAiResultSchema = z.object({ id: z.string().uuid(), source: ancaAiSourceSchema, model: z.string().min(1).max(500), thinking: ancaAiThinkingSchema, text: z.string().max(75000), durationSeconds: z.number().finite().nonnegative(), tokens: z.object({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative(), total: z.number().int().nonnegative() }).nullable(), createdAt: z.iso.datetime(), status: z.enum(['completed', 'failed']), error: z.string().max(200).nullable() });
export const ancaAiComparisonSchema = z.object({ text: z.string().max(75000), model: z.string().min(1).max(500), source: ancaAiSourceSchema, thinking: ancaAiThinkingSchema, resultIds: z.tuple([z.string().uuid(), z.string().uuid()]), durationSeconds: z.number().finite().nonnegative(), createdAt: z.iso.datetime(), status: z.enum(['completed', 'failed']), error: z.string().max(200).nullable() });
export const ancaAiCaseSchema = z.object({ id: z.string().uuid(), title: z.string().min(1).max(160), task: z.string().min(1).max(12000), context: z.string().max(60000), criteria: z.string().max(6000), createdAt: z.iso.datetime(), results: z.array(ancaAiResultSchema).max(10), comparison: ancaAiComparisonSchema.nullable() });
export const ancaAiInspectSchema = z.object({ config: ancaAiConfigSchema, models: z.array(ancaAiModelSchema).max(2000), endpoint: z.string().max(500).nullable(), configured: z.boolean(), warning: z.string().max(200).nullable() });

export type AncaAiSource = z.infer<typeof ancaAiSourceSchema>;
export type AncaAiThinking = z.infer<typeof ancaAiThinkingSchema>;
export type AncaAiModel = z.infer<typeof ancaAiModelSchema>;
export type AncaAiConfig = z.infer<typeof ancaAiConfigSchema>;
export type AncaAiSelection = z.infer<typeof ancaAiSelectionSchema>;
export type AncaAiSaveConfigInput = z.infer<typeof ancaAiSaveConfigInputSchema>;
export type AncaAiCaseInput = z.infer<typeof ancaAiCaseInputSchema>;
export type AncaAiRunInput = z.infer<typeof ancaAiRunInputSchema>;
export type AncaAiResult = z.infer<typeof ancaAiResultSchema>;
export type AncaAiComparison = z.infer<typeof ancaAiComparisonSchema>;
export type AncaAiCase = z.infer<typeof ancaAiCaseSchema>;
export type AncaAiInspect = z.infer<typeof ancaAiInspectSchema>;
export interface AncaAiProbeResult { ok: boolean; source: AncaAiSource; model: string; durationSeconds: number; error: string | null; }
export interface AncaAiCaseSummary { id: string; title: string; createdAt: string; resultCount: number; }
