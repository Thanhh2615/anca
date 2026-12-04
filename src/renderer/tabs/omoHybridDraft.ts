import { hybridSelectionSchema, type HybridControlSnapshot, type HybridPatch } from '../../shared/omo-hybrid-control';

function equalValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
  return left === right;
}

export function normalizeHybridPatch(patch: HybridPatch, snapshot: HybridControlSnapshot): HybridPatch {
  const routes = patch.routes?.flatMap(entry => {
    const current = snapshot.routes.find(route => route.role === entry.role);
    if (entry.action === 'reset') return snapshot.savedSelections[entry.role] ? [entry] : [];
    const changedFields = Object.fromEntries(Object.entries(entry.selection ?? {}).filter(([key, value]) => current && value !== Reflect.get(current, key)));
    // A new model resolves its own default unless the chosen effort is explicit.
    const selection = hybridSelectionSchema.parse({ ...changedFields, ...('model' in changedFields ? { effort: entry.selection?.effort ?? current?.effort ?? 'default' } : {}) });
    return Object.keys(selection).length ? [{ ...entry, selection }] : [];
  });
  const policy = Object.fromEntries(Object.entries(patch.policy ?? {}).filter(([key, value]) => !equalValue(value, Reflect.get(snapshot.policy, key))));
  const exploreCurrent = { model: snapshot.explore?.model?.split('#')[0] ?? '', effort: snapshot.explore?.model?.split('#')[1] ?? 'default', steps: snapshot.explore?.steps ?? 12 };
  const exploreFields = Object.fromEntries(Object.entries(patch.explore ?? {}).filter(([key, value]) => key !== 'action' && value !== Reflect.get(exploreCurrent, key)));
  const explore = patch.explore?.action === 'reset' ? patch.explore : Object.keys(exploreFields).length ? {
    ...exploreFields, action: 'set' as const,
    ...('model' in exploreFields ? { effort: patch.explore?.effort ?? exploreCurrent.effort } : {}),
  } : undefined;
  return {
    ...(routes?.length ? { routes } : {}),
    ...(Object.keys(policy).length ? { policy } : {}),
    ...(explore ? { explore } : {}),
    ...(patch.syncInitialOrchestrator ? { syncInitialOrchestrator: true } : {}),
  };
}

const fieldLabels: Record<string, string> = {
  workerTimeoutSeconds: 'Thời gian Native (giây)', maxCorrectionAttempts: 'Số lần sửa tối đa', criticalReviewMode: 'Critical Review',
  exploreRoles: 'Vai trò dùng Explore', exploreOutputCharacters: 'Độ dài kết quả Explore', model: 'Model', effort: 'Mức suy luận', steps: 'Số bước Explore',
};

function labelValue(value: unknown): string {
  if (value === undefined || value === null) return 'Chưa đặt';
  if (Array.isArray(value)) return value.join(', ') || 'Không có';
  if (value === 'conditional') return 'Theo rủi ro';
  if (value === 'required') return 'Bắt buộc';
  return String(value);
}

export function describeHybridChange(before: string, after: string): { label: string; before: string; after: string }[] {
  try {
    const previous: unknown = JSON.parse(before);
    const next: unknown = JSON.parse(after);
    if (previous && next && typeof previous === 'object' && typeof next === 'object' && !Array.isArray(previous) && !Array.isArray(next)) {
      return [...new Set([...Object.keys(previous), ...Object.keys(next)])].flatMap(key => {
        const previousValue: unknown = Reflect.get(previous, key);
        const nextValue: unknown = Reflect.get(next, key);
        return equalValue(previousValue, nextValue) ? [] : [{ label: fieldLabels[key] ?? key, before: labelValue(previousValue), after: labelValue(nextValue) }];
      });
    }
  } catch { /* Route changes are plain provider/model#effort strings. */ }
  return [{ label: 'Giá trị', before: before || 'Chưa đặt', after: after || 'Chưa đặt' }];
}
