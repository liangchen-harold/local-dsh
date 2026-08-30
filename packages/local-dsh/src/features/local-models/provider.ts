import type { Context } from '@deepseek-ai/cordis'
import type { SettingsScope } from '../../platform/dsh/settings.ts'
import { type LlamaStatus, bridgeState, callBridge, readyStatus } from '../../platform/control-bridge/client.ts'
import { LLM_SETTINGS } from '../../platform/dsh/settings.ts'
import { LOCAL_API_KEY_ENV, PROVIDER_ID } from './settings.ts'
import type { LocalModelsSettingsScope } from './types.ts'

export async function activateModel(ctx: Context, status: LlamaStatus): Promise<void> {
  const endpoint = status.endpoint as string
  const model = status.modelAlias as string
  const contextWindow = status.contextWindow as number
  const apiKey = process.env[LOCAL_API_KEY_ENV]
  if (apiKey === undefined || apiKey.length === 0) {
    throw new Error('Local DSH Service credentials are unavailable')
  }
  const provider = {
    displayName: 'Local DSH',
    apiKeyEnv: LOCAL_API_KEY_ENV,
    api: 'openai-completions',
    baseURL: `${endpoint}/v1`,
    defaultInput: ['text'],
    models: [{
      id: model,
      name: status.modelLabel,
      contextWindow,
      maxTokens: 8192,
      input: ['text'],
    }],
  }
  const settings = ctx.settings.get(LLM_SETTINGS) as { providers?: Record<string, unknown> } | undefined
  if (JSON.stringify(settings?.providers?.[PROVIDER_ID]) === JSON.stringify(provider)) return

  const probe = await fetch(`${endpoint}/v1/models`, {
    headers: { authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(5_000),
  })
  if (!probe.ok) {
    throw new Error(`Local DSH Service credential verification failed: HTTP ${probe.status}`)
  }
  await ctx.settings.mutate(LLM_SETTINGS, [{
    op: 'set',
    path: ['providers', PROVIDER_ID],
    value: provider,
  }])
}

async function deactivateModel(ctx: Context): Promise<void> {
  const settings = ctx.settings.get(LLM_SETTINGS) as { providers?: Record<string, unknown> } | undefined
  if (settings?.providers?.[PROVIDER_ID] === undefined) return
  await ctx.settings.mutate(LLM_SETTINGS, [{
    op: 'unset',
    path: ['providers', PROVIDER_ID],
  }])
}

export async function reconcileInference(
  ctx: Context,
  localSettings: SettingsScope<LocalModelsSettingsScope>,
): Promise<void> {
  const state = bridgeState(await callBridge('/v1/state', 'GET'))
  const inference = localSettings.get().localInference
  if (state.runtime.edition === 'lite') {
    if (inference.enabled) {
      await localSettings.update({ localInference: { enabled: false } })
    }
    await deactivateModel(ctx)
    return
  }
  const selected = inference.modelId === undefined
    ? undefined
    : state.models.find((model) => model.id === inference.modelId)

  if (!inference.enabled || selected?.installed !== true) {
    if (state.llama.state !== 'stopped') await callBridge('/v1/llama/stop', 'POST')
    await deactivateModel(ctx)
    return
  }

  try {
    const status = readyStatus(await callBridge('/v1/llama/ensure', 'POST', {
      modelId: selected.id,
    }))
    const current = localSettings.get().localInference
    if (!current.enabled || current.modelId !== selected.id) {
      await callBridge('/v1/llama/stop', 'POST')
      await deactivateModel(ctx)
      return
    }
    await activateModel(ctx, status)
  } catch (error) {
    await deactivateModel(ctx)
    throw error
  }
}
