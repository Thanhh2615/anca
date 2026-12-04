import type { OmniRouteCallLog, OmniRouteOutputTiming } from './types';

function isOmniRouteOutputTiming(value: unknown): value is OmniRouteOutputTiming {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const allowedKeys = ['version', 'source', 'boundary', 'generationMs', 'outputEvents', 'complete', 'usageSource', 'tokenScope'];
  return Object.keys(value).every((key) => allowedKeys.includes(key))
    && 'version' in value && value.version === 1
    && 'source' in value && value.source === 'gateway_sse_output'
    && 'boundary' in value && value.boundary === 'first_to_last_output'
    && 'generationMs' in value && typeof value.generationMs === 'number' && Number.isFinite(value.generationMs) && value.generationMs > 0
    && 'outputEvents' in value && typeof value.outputEvents === 'number' && Number.isInteger(value.outputEvents) && value.outputEvents >= 2
    && 'complete' in value && value.complete === true
    && 'usageSource' in value && value.usageSource === 'reported'
    && 'tokenScope' in value && value.tokenScope === 'observed_output';
}

export function getOmniRouteOutputSpeed(log: Pick<OmniRouteCallLog, 'output_tokens' | 'output_timing' | 'request_duration_ms' | 'usage_provenance' | 'status'>): { value: number; kind: 'gateway-output' | 'request-average' } | null {
  if (typeof log.status !== 'string' || !/^2\d{2}$/.test(log.status)) return null;
  const tokens = log.output_tokens;
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || !Number.isInteger(tokens) || tokens <= 0 || log.usage_provenance === 'estimated' || log.usage_provenance === 'absent') return null;
  const timing = log.output_timing;
  if (isOmniRouteOutputTiming(timing)) {
    const value = tokens * 1000 / timing.generationMs;
    return Number.isFinite(value) ? { value, kind: 'gateway-output' } : null;
  }
  if (log.output_timing !== undefined && log.output_timing !== null) return null;
  if (log.usage_provenance !== 'reported' && log.usage_provenance !== 'log-derived') return null;
  const duration = log.request_duration_ms;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return null;
  const value = tokens * 1000 / duration;
  return Number.isFinite(value) ? { value, kind: 'request-average' } : null;
}

