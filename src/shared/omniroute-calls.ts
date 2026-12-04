import type { OmniRouteCallLog } from './types';

const isIgnoredModel = (model: unknown): boolean => {
  if (typeof model !== 'string') return false;
  const normalized = model.trim().toLowerCase();
  return (
    normalized === 'connection-test' ||
    normalized === 'model-sync' ||
    normalized.startsWith('model-sync') ||
    normalized.startsWith('models-sync') ||
    normalized.startsWith('model_sync')
  );
};

export const isOmniRouteActivityCall = (call: Pick<OmniRouteCallLog, 'model' | 'requestedModel'>): boolean =>
  ![call.model, call.requestedModel].some(isIgnoredModel);

const INTERNAL_PROVIDER_PATTERN = /^openai-compatible(-chat)?-[0-9a-f-]{36}$/i;

export const formatOmniRoutePackage = (comboOrPackage?: string): string => {
  if (!comboOrPackage || INTERNAL_PROVIDER_PATTERN.test(comboOrPackage)) {
    return 'Gói chuẩn';
  }
  return comboOrPackage;
};

export const formatOmniRouteRoute = (call: Pick<OmniRouteCallLog, 'combo' | 'package' | 'provider'>): string => {
  const direct = call.combo || call.package;
  if (direct && !INTERNAL_PROVIDER_PATTERN.test(direct)) return direct;
  if (call.provider) {
    if (INTERNAL_PROVIDER_PATTERN.test(call.provider) || call.provider.startsWith('openai-compatible')) {
      return 'OpenAI Compatible';
    }
    return call.provider;
  }
  return 'OmniRoute';
};
