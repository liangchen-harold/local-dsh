import type { Context } from '@deepseek-ai/cordis'
import type { SettingsScope } from '../../platform/dsh/settings.ts'
import {
  type BridgeReply,
  type BridgeState,
  type LlamaStatus,
  ControlError,
  bridgeState,
  callBridge,
  readyStatus,
} from '../../platform/control-bridge/client.ts'
import { activateModel } from './provider.ts'
import { MODEL_ID_PATTERN, PROVIDER_ID } from './settings.ts'
import type { LocalModelsSettingsScope } from './types.ts'

export type Reconcile = () => Promise<void>
export type WatchDownload = (modelId: string) => void

export function modelIdFrom(body: Record<string, unknown>): string {
  const value = body.modelId
  if (typeof value !== 'string' || !MODEL_ID_PATTERN.test(value)) {
    throw new Error('modelId is invalid')
  }
  return value
}

export function enabledFrom(body: Record<string, unknown>): boolean {
  if (typeof body.enabled !== 'boolean') throw new Error('enabled must be a boolean')
  return body.enabled
}

async function requireLocalInference(): Promise<void> {
  const state = bridgeState(await callBridge('/v1/state', 'GET'))
  if (state.runtime.edition === 'lite') {
    throw new ControlError(
      'The lite edition does not include local inference',
      'local_inference_unavailable',
    )
  }
}

/// 当设置与 llama 状态表明本地推理已就绪时注册 Provider；返回是否已注册。
export async function activateProviderIfReady(
  ctx: Context,
  localSettings: SettingsScope<LocalModelsSettingsScope>,
  state: BridgeState,
): Promise<boolean> {
  const config = localSettings.get()
  if (
    state.runtime.edition === 'full' &&
    config.localInference.enabled &&
    state.llama.state === 'ready' &&
    state.llama.modelId === config.localInference.modelId
  ) {
    await activateModel(ctx, readyStatus({ status: 200, body: JSON.stringify(state.llama) }))
    return true
  }
  return false
}

export async function setInference(
  ctx: Context,
  localSettings: SettingsScope<LocalModelsSettingsScope>,
  enabled: boolean,
  reconcile: Reconcile,
): Promise<void> {
  if (enabled) await requireLocalInference()
  await localSettings.update({ localInference: { enabled } })
  if (enabled) {
    // 开启：同步等待 llama.cpp 启动与 Provider 注册；失败向上抛出（界面收到错误）。
    await reconcile()
  } else {
    // 关闭：后台停止，可以立即返回。
    void reconcile().catch((error: unknown) => { ctx.logger.error(error) })
  }
}

export async function setSelection(
  ctx: Context,
  localSettings: SettingsScope<LocalModelsSettingsScope>,
  modelId: string,
  reconcile: Reconcile,
): Promise<void> {
  await requireLocalInference()
  await localSettings.update({ localInference: { modelId } })
  await reconcile()
}

/// 明确选择运行模型（供 `app` 层在下载后等场景调用）。
export async function selectModel(
  localSettings: SettingsScope<LocalModelsSettingsScope>,
  modelId: string,
): Promise<void> {
  await localSettings.update({ localInference: { modelId } })
}

export async function startDownload(
  modelId: string,
  watchDownload: WatchDownload,
): Promise<BridgeReply> {
  const reply = await callBridge('/v1/models/download', 'POST', { modelId })
  if (reply.status >= 200 && reply.status < 300) {
    watchDownload(modelId)
  }
  return reply
}

export async function cancelDownload(modelId: string): Promise<BridgeReply> {
  return callBridge('/v1/models/download/cancel', 'POST', { modelId })
}

export async function ensureLlama(
  ctx: Context,
  localSettings: SettingsScope<LocalModelsSettingsScope>,
  modelId: string,
  reconcile: Reconcile,
): Promise<void> {
  await requireLocalInference()
  await localSettings.update({ localInference: { enabled: true, modelId } })
  await reconcile()
}

export function runningModelIsReady(reply: BridgeReply): boolean {
  const state = JSON.parse(reply.body) as { providerReady?: boolean; llama?: LlamaStatus }
  return state.providerReady === true && state.llama?.modelAlias !== undefined
}

export async function makeRunningModelDefault(ctx: Context, reply: BridgeReply): Promise<void> {
  const state = JSON.parse(reply.body) as { providerReady?: boolean; llama?: LlamaStatus }
  const model = state.llama?.modelAlias
  if (state.providerReady !== true || model === undefined) return
  await ctx.agentDefaultModel.saveSelection({ provider: PROVIDER_ID, model })
}
