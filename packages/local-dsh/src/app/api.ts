import type { IncomingMessage, ServerResponse } from 'node:http'

import type { Context } from '@deepseek-ai/cordis'
import type { SettingsScope } from '../platform/dsh/settings.ts'
import { type BridgeReply, ControlError, bridgeState, callBridge, forward } from '../platform/control-bridge/client.ts'
import {
  activateProviderIfReady,
  cancelDownload,
  enabledFrom,
  ensureLlama,
  makeRunningModelDefault,
  modelIdFrom,
  runningModelIsReady,
  selectModel,
  setInference,
  setSelection,
  startDownload,
  type Reconcile,
  type WatchDownload,
} from '../features/local-models/api.ts'
import {
  completeMarketplaceStep,
  goPrevious,
  nextStepOf,
  onboardingStepOf,
  setupModeFrom,
} from '../features/onboarding/settings.ts'
import { ONBOARDING_VERSION } from '../features/onboarding/types.ts'
import { marketplaceFrom, saveMarketplace } from '../features/marketplace/settings.ts'
import { normalizeUnavailableLocalInference } from './migration.ts'
import type { LocalDshSettings } from './types.ts'

export const API_ROOT = '/api/local-models'
const MAX_BODY_BYTES = 64 * 1024

export function json(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(buffer)
  }
  if (chunks.length === 0) return {}
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('request body must be a JSON object')
  }
  return value as Record<string, unknown>
}

/// 聚合跨 feature 的当前状态（Local Models 状态 + Provider 就绪 + 向导步骤 + 市场选择）。
async function stateReply(
  ctx: Context,
  localSettings: SettingsScope<LocalDshSettings>,
): Promise<BridgeReply> {
  const reply = await callBridge('/v1/state', 'GET')
  if (reply.status < 200 || reply.status >= 300) return reply
  const state = bridgeState(reply)
  await normalizeUnavailableLocalInference(localSettings, state)
  const providerReady = await activateProviderIfReady(ctx, localSettings, state)
  const config = localSettings.get()
  const { legacySelectedModelId: _legacySelectedModelId, ...publicState } = state
  return {
    status: reply.status,
    body: JSON.stringify({
      ...publicState,
      onboardingVersion: config.onboardingVersion,
      onboardingStep: onboardingStepOf(config),
      onboardingModelMode: config.onboardingModelMode,
      localInference: config.localInference,
      marketplace: config.marketplace,
      providerReady,
    }),
  }
}

export async function handle(
  ctx: Context,
  localSettings: SettingsScope<LocalDshSettings>,
  reconcile: Reconcile,
  watchDownload: WatchDownload,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://local-dsh.invalid')
  if (req.method === 'GET' && url.pathname === `${API_ROOT}/state`) {
    forward(res, await stateReply(ctx, localSettings))
    return
  }

  if (req.method !== 'POST') {
    json(res, 405, { error: 'method not allowed' })
    return
  }

  const body = await readJson(req)
  if (url.pathname === `${API_ROOT}/marketplace`) {
    await saveMarketplace(localSettings, marketplaceFrom(body))
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup/marketplace`) {
    const marketplace = marketplaceFrom(body)
    await saveMarketplace(localSettings, marketplace)
    await completeMarketplaceStep(localSettings)
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup/previous`) {
    await goPrevious(localSettings)
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup/next`) {
    const config = localSettings.get()
    if (onboardingStepOf(config) === 'marketplace') {
      throw new ControlError('The onboarding is already on its final step')
    }
    const next = nextStepOf(config)
    if (next === undefined) {
      throw new ControlError('Choose a model option before continuing')
    }
    if (config.onboardingModelMode === 'local') {
      const state = bridgeState(await callBridge('/v1/state', 'GET'))
      if (state.runtime.edition === 'lite') {
        throw new ControlError(
          'The lite edition does not include local inference',
          'local_inference_unavailable',
        )
      }
    }
    if (config.onboardingModelMode === 'local' && onboardingStepOf(config) === 'local-model') {
      await reconcile()
      const reply = await stateReply(ctx, localSettings)
      if (!runningModelIsReady(reply)) {
        throw new ControlError('The local model must be ready before continuing')
      }
      await makeRunningModelDefault(ctx, reply)
      await localSettings.update({ onboardingStep: 'marketplace' })
    } else {
      await localSettings.update({ onboardingStep: next })
    }
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/inference`) {
    await setInference(ctx, localSettings, enabledFrom(body), reconcile)
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/selection`) {
    await setSelection(ctx, localSettings, modelIdFrom(body), reconcile)
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup`) {
    // 向导选择模式：跨领域提交（onboarding 字段 + localInference 开关）由 app 编排。
    const mode = setupModeFrom(body)
    if (mode === 'local') {
      const state = bridgeState(await callBridge('/v1/state', 'GET'))
      if (state.runtime.edition === 'lite') {
        throw new ControlError(
          'The lite edition does not include local inference',
          'local_inference_unavailable',
        )
      }
    }
    await localSettings.update({
      onboardingStep: 'model-choice',
      onboardingModelMode: mode,
      localInference: { enabled: mode === 'local' },
    })
    void reconcile().catch((error: unknown) => { ctx.logger.error(error) })
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/download`) {
    const modelId = modelIdFrom(body)
    const reply = await startDownload(modelId, watchDownload)
    if (reply.status >= 200 && reply.status < 300) {
      // 向导早期（onboardingVersion 未完成）下载首个模型时自动设为明确选择。
      const config = localSettings.get()
      const state = bridgeState(await callBridge('/v1/state', 'GET'))
      const selected = state.models.find((model) => model.id === config.localInference.modelId)
      if (
        config.localInference.enabled &&
        (config.localInference.modelId === undefined ||
          (config.onboardingVersion < ONBOARDING_VERSION && selected?.installed !== true))
      ) {
        await selectModel(localSettings, modelId)
      }
    }
    forward(res, reply)
    return
  }
  if (url.pathname === `${API_ROOT}/download/cancel`) {
    forward(res, await cancelDownload(modelIdFrom(body)))
    return
  }
  if (url.pathname === `${API_ROOT}/llama/ensure`) {
    await ensureLlama(ctx, localSettings, modelIdFrom(body), reconcile)
    const reply = await stateReply(ctx, localSettings)
    await makeRunningModelDefault(ctx, reply)
    forward(res, reply)
    return
  }
  json(res, 404, { error: 'not found' })
}
