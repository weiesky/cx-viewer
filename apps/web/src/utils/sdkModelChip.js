import { apiUrl, getBasePath } from './apiUrl.js';

// Keep the existing proxy editor for explicit profile rewrites. Native SDK
// selection fills its composer slot, including a previously unknown default.
export function shouldRenderSdkModelChip({ sdkMode, proxyChipVisible }) {
  return !!sdkMode && !proxyChipVisible;
}

// WorkspaceRoot remounts on navigation. Keep the last successful list scoped
// to this tab, deployment and native instance, without storing the URL token.
const cacheKey = instance => 'cxv.sdkModels.v1:' + JSON.stringify([getBasePath(), instance]);
const optionalText = value => value == null || typeof value === 'string';
function validCatalog(data) {
  return optionalText(data.model)
    && optionalText(data.reasoningEffort) && optionalText(data.serviceTier)
    && Array.isArray(data.models) && data.models.length > 0 && data.models.every(m =>
      typeof m?.model === 'string' && optionalText(m.displayName) && optionalText(m.description)
      && Array.isArray(m.supportedReasoningEfforts)
      && m.supportedReasoningEfforts.every(e => typeof e?.reasoningEffort === 'string')
      && (m.serviceTiers == null || (Array.isArray(m.serviceTiers) && m.serviceTiers.every(tier =>
        typeof tier?.id === 'string' && typeof tier.name === 'string' && optionalText(tier.description)))));
}

export function readCachedSdkModels(instance) {
  if (!instance) return null;
  try {
    const data = JSON.parse(sessionStorage.getItem(cacheKey(instance)));
    if (data?.instanceKey !== instance || !validCatalog(data)) return null;
    // Ignore revisions and busy flags even in entries saved by older builds.
    const { model, reasoningEffort, serviceTier, models } = data;
    return { instanceKey: instance, model, reasoningEffort, serviceTier, models };
  } catch { return null; }
}

export function cacheSdkModels({ instanceKey, model, reasoningEffort, serviceTier, models }) {
  try {
    sessionStorage.setItem(cacheKey(instanceKey), JSON.stringify({ instanceKey, model, reasoningEffort, serviceTier, models }));
  } catch { /* The mounted picker still keeps its in-memory list. */ }
}

export async function requestSdkModels({ instanceKey, selection, signal } = {}) {
  const expected = instanceKey || new URLSearchParams(window.location.search).get('instance');
  const path = selection ? '/api/sdk-model' : '/api/sdk-models';
  const response = await fetch(apiUrl(`${path}${expected ? `?instance=${encodeURIComponent(expected)}` : ''}`), {
    signal, ...(selection ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...selection, instanceKey: expected }) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Could not load Codex models'), { code: data.code });
  if (typeof data.instanceKey !== 'string' || !data.instanceKey || (expected && data.instanceKey !== expected)) {
    throw new Error('Model selection belongs to a different workspace');
  }
  if (!data.revision || typeof data.revision !== 'string' || !validCatalog(data)) throw new Error('Invalid Codex model list');
  return data;
}
