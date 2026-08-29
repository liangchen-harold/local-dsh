import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { settingsNamespace, type SettingsScope } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'

const API_ROOT = '/api/local-models'
const PROVIDER_ID = 'local-llama'
const LOCAL_API_KEY_ENV = 'LOCAL_DSH_LLAMA_API_KEY'
const LLM_SETTINGS = settingsNamespace('llm-pi-ai')
const LOCAL_DSH_SETTINGS = settingsNamespace('local-dsh')
const ONBOARDING_VERSION = 2
const MAX_BODY_BYTES = 64 * 1024
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/
const MARKETPLACE_PATCH_START = '# Local DSH marketplace selection (managed)'
const MARKETPLACE_PATCH_END = '# End Local DSH marketplace selection'

type Marketplace = 'none' | 'dshmarket' | 'dsh-fish'
type OnboardingStep = 'model-choice' | 'local-model' | 'marketplace'
type StoredOnboardingStep = OnboardingStep | 'model'
type OnboardingModelMode = 'unselected' | 'local' | 'external'

interface LocalDshSettings {
  onboardingVersion: number
  onboardingStep: StoredOnboardingStep
  onboardingModelMode: OnboardingModelMode
  marketplace: Marketplace
  localInference: {
    enabled: boolean
    modelId?: string
  }
}

const LocalDshSettingsSchema: z<LocalDshSettings> = z.object({
  onboardingVersion: z.number().step(1).min(0).default(0),
  onboardingStep: z.union(['model-choice', 'local-model', 'marketplace', 'model']).default('model-choice'),
  onboardingModelMode: z.union(['unselected', 'local', 'external']).default('unselected'),
  marketplace: z.union(['none', 'dshmarket', 'dsh-fish']).default('none'),
  localInference: z.object({
    enabled: z.boolean().default(false),
    modelId: z.string().pattern(MODEL_ID_PATTERN),
  }),
})

interface LlamaStatus {
  state: string
  modelId?: string
  modelAlias?: string
  modelLabel?: string
  endpoint?: string
  contextWindow?: number
  message?: string
}

interface BridgeReply {
  status: number
  body: string
}

class ControlError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
  }
}

interface BridgeModelStatus {
  id: string
  installed: boolean
  downloading: boolean
}

interface BridgeState {
  models: BridgeModelStatus[]
  hardware: {
    platform: string
    backend?: string
    capacityMetric?: 'unifiedMemoryGiB' | 'dedicatedVramGiB'
    capacityGiB?: number
    recommendedModelId?: string
  }
  llama: LlamaStatus
  legacySelectedModelId?: string
  versions: {
    localDsh: string
    dsh: string
    llamaCpp: string
    node: string
    pnpm: string
  }
}

export const name = 'local-dsh-models'
export const inject = ['webServer', 'settings', 'agentDefaultModel']

function json(res: ServerResponse, status: number, value: unknown): void {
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

function modelIdFrom(body: Record<string, unknown>): string {
  const value = body.modelId
  if (typeof value !== 'string' || !MODEL_ID_PATTERN.test(value)) {
    throw new Error('modelId is invalid')
  }
  return value
}

function enabledFrom(body: Record<string, unknown>): boolean {
  if (typeof body.enabled !== 'boolean') throw new Error('enabled must be a boolean')
  return body.enabled
}

function setupModeFrom(body: Record<string, unknown>): 'local' | 'external' {
  if (body.mode !== 'local' && body.mode !== 'external') {
    throw new Error('mode must be local or external')
  }
  return body.mode
}

function marketplaceFrom(body: Record<string, unknown>): Marketplace {
  if (body.marketplace === 'none' || body.marketplace === 'dshmarket' || body.marketplace === 'dsh-fish') {
    return body.marketplace
  }
  throw new Error('marketplace is invalid')
}

function onboardingStepOf(config: LocalDshSettings): OnboardingStep {
  // Version 1 completed the former, model-only flow. Keep those users on the
  // newly added marketplace step until their persisted setting is migrated.
  if (config.onboardingVersion === ONBOARDING_VERSION - 1) return 'marketplace'
  if (config.onboardingStep === 'model') {
    return config.onboardingModelMode === 'local' ? 'local-model' : 'model-choice'
  }
  return config.onboardingStep
}

function marketplacePatch(marketplace: Marketplace): string {
  const hubDisabled = marketplace !== 'dsh-fish'
  const marketDisabled = marketplace !== 'dshmarket'
  return `${MARKETPLACE_PATCH_START}\n- id: hub\n  disabled: ${hubDisabled}\n- id: dsh-market\n  disabled: ${marketDisabled}\n${MARKETPLACE_PATCH_END}\n`
}

async function synchronizeMarketplacePatch(marketplace: Marketplace): Promise<void> {
  const home = process.env.DSH_HOME
  if (home === undefined || home.length === 0) throw new Error('DSH_HOME is unavailable')
  const path = join(home, 'profiles', 'local-dsh', 'cordis.patch.yml')
  let current: string
  try {
    current = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    current = ''
  }
  const start = current.indexOf(MARKETPLACE_PATCH_START)
  const end = current.indexOf(MARKETPLACE_PATCH_END)
  if (start < 0 || end < start) {
    throw new Error('Local DSH marketplace patch is missing')
  }
  const after = end + MARKETPLACE_PATCH_END.length
  const beforeText = current.slice(0, start).trimEnd()
  const afterText = current.slice(after).replace(/^\s*/, '')
  const next = `${beforeText}${beforeText.length === 0 ? '' : '\n\n'}${marketplacePatch(marketplace)}${afterText.length === 0 ? '' : `\n${afterText}`}`
  if (next === current) return
  const temporary = `${path}.part-${process.pid}`
  await writeFile(temporary, next, 'utf8')
  try {
    await rename(temporary, path)
  } catch {
    await writeFile(path, next, 'utf8')
  }
}

let marketplacePatchTail: Promise<void> = Promise.resolve()

function queueMarketplacePatch(marketplace: Marketplace): Promise<void> {
  const next = marketplacePatchTail.then(() => synchronizeMarketplacePatch(marketplace))
  marketplacePatchTail = next.catch(() => {})
  return next
}

function bridgeConfig(): { url: string; token: string } {
  const url = process.env.LOCAL_DSH_CONTROL_URL
  const token = process.env.LOCAL_DSH_CONTROL_TOKEN
  if (url === undefined || token === undefined) {
    throw new Error('Local DSH control bridge is unavailable')
  }
  return { url: url.replace(/\/$/, ''), token }
}

async function callBridge(path: string, method: 'GET' | 'POST', body?: unknown): Promise<BridgeReply> {
  const bridge = bridgeConfig()
  const response = await fetch(`${bridge.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${bridge.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(75_000),
  })
  return { status: response.status, body: await response.text() }
}

function forward(res: ServerResponse, reply: BridgeReply): void {
  res.statusCode = reply.status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(reply.body)
}

function bridgeState(reply: BridgeReply): BridgeState {
  if (reply.status < 200 || reply.status >= 300) {
    throw new Error(`Local DSH control bridge returned HTTP ${reply.status}`)
  }
  return JSON.parse(reply.body) as BridgeState
}

function readyStatus(reply: BridgeReply): LlamaStatus {
  if (reply.status < 200 || reply.status >= 300) {
    const value = JSON.parse(reply.body) as { error?: string; code?: string }
    throw new ControlError(
      value.error ?? `Local DSH Service failed to start: HTTP ${reply.status}`,
      value.code,
    )
  }
  const status = JSON.parse(reply.body) as LlamaStatus
  if (
    status.state !== 'ready' ||
    status.endpoint === undefined ||
    status.modelAlias === undefined ||
    status.modelLabel === undefined ||
    !Number.isSafeInteger(status.contextWindow) ||
    (status.contextWindow as number) <= 0
  ) {
    throw new Error(status.message ?? 'Local DSH Service is not ready')
  }
  const endpoint = new URL(status.endpoint)
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1') {
    throw new Error('Local DSH Service returned a non-local endpoint')
  }
  return status
}

async function activateModel(ctx: Context, status: LlamaStatus): Promise<void> {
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

async function reconcileInference(
  ctx: Context,
  localSettings: SettingsScope<LocalDshSettings>,
): Promise<void> {
  const state = bridgeState(await callBridge('/v1/state', 'GET'))
  const inference = localSettings.get().localInference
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

async function synchronizeState(
  ctx: Context,
  localSettings: SettingsScope<LocalDshSettings>,
  reply: BridgeReply,
): Promise<BridgeReply> {
  if (reply.status < 200 || reply.status >= 300) return reply
  const state = bridgeState(reply)
  const config = localSettings.get()
  let providerReady = false
  if (
    config.localInference.enabled &&
    state.llama.state === 'ready' &&
    state.llama.modelId === config.localInference.modelId
  ) {
    await activateModel(ctx, readyStatus({ status: 200, body: JSON.stringify(state.llama) }))
    providerReady = true
  }
  const { legacySelectedModelId: _legacySelectedModelId, ...publicState } = state
  return {
    status: reply.status,
    body: JSON.stringify({
      ...publicState,
      onboardingVersion: config.onboardingVersion,
      onboardingStep: onboardingStepOf(config),
      onboardingModelMode: config.onboardingModelMode,
      localInference: config.localInference,
      providerReady,
    }),
  }
}

async function migrateLegacySettings(
  ctx: Context,
  localSettings: SettingsScope<LocalDshSettings>,
): Promise<void> {
  const state = bridgeState(await callBridge('/v1/state', 'GET'))
  const legacyModelId = state.legacySelectedModelId
  if (
    legacyModelId === undefined ||
    !state.models.some((model) => model.id === legacyModelId && model.installed)
  ) return

  const descriptor = ctx.settings.describe().find((entry) => entry.ns === LOCAL_DSH_SETTINGS)
  const user = descriptor?.user as { localInference?: Record<string, unknown> } | undefined
  const userInference = user?.localInference
  if (
    userInference !== undefined &&
    (Object.hasOwn(userInference, 'enabled') || Object.hasOwn(userInference, 'modelId'))
  ) return

  await localSettings.update({
    onboardingVersion: 0,
    onboardingStep: 'marketplace',
    onboardingModelMode: 'local',
    localInference: { enabled: true, modelId: legacyModelId },
  })
}

async function migrateOnboardingSettings(
  localSettings: SettingsScope<LocalDshSettings>,
): Promise<void> {
  const config = localSettings.get()
  if (config.onboardingVersion === ONBOARDING_VERSION - 1) {
    const onboardingModelMode = config.localInference.enabled ? 'local' : 'external'
    await localSettings.update({
      onboardingVersion: 0,
      onboardingStep: 'marketplace',
      onboardingModelMode,
    })
    return
  }
  if (config.onboardingStep === 'model') {
    await localSettings.update({ onboardingStep: onboardingStepOf(config) })
  }
}

async function repairPendingRecommendedSelection(
  localSettings: SettingsScope<LocalDshSettings>,
): Promise<void> {
  const config = localSettings.get()
  if (
    config.onboardingVersion >= ONBOARDING_VERSION ||
    onboardingStepOf(config) !== 'local-model' ||
    config.onboardingModelMode !== 'local' ||
    !config.localInference.enabled ||
    config.localInference.modelId === undefined
  ) return

  const state = bridgeState(await callBridge('/v1/state', 'GET'))
  const selected = state.models.find((model) => model.id === config.localInference.modelId)
  const installed = state.models.filter((model) => model.installed)
  if (
    config.localInference.modelId === state.hardware.recommendedModelId &&
    selected?.installed !== true &&
    installed.length === 1
  ) {
    await localSettings.update({ localInference: { modelId: installed[0].id } })
  }
}

type Reconcile = () => Promise<void>
type WatchDownload = (modelId: string) => void

async function stateReply(
  ctx: Context,
  localSettings: SettingsScope<LocalDshSettings>,
): Promise<BridgeReply> {
  const reply = await synchronizeState(ctx, localSettings, await callBridge('/v1/state', 'GET'))
  if (reply.status < 200 || reply.status >= 300) return reply
  const state = JSON.parse(reply.body) as Record<string, unknown>
  state.marketplace = localSettings.get().marketplace
  return { ...reply, body: JSON.stringify(state) }
}

async function makeRunningModelDefault(ctx: Context, reply: BridgeReply): Promise<void> {
  const state = JSON.parse(reply.body) as { providerReady?: boolean; llama?: LlamaStatus }
  const model = state.llama?.modelAlias
  if (state.providerReady !== true || model === undefined) return
  await ctx.agentDefaultModel.saveSelection({ provider: PROVIDER_ID, model })
}

function runningModelIsReady(reply: BridgeReply): boolean {
  const state = JSON.parse(reply.body) as { providerReady?: boolean; llama?: LlamaStatus }
  return state.providerReady === true && state.llama?.modelAlias !== undefined
}

async function handle(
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
    const marketplace = marketplaceFrom(body)
    await localSettings.update({ marketplace })
    await queueMarketplacePatch(marketplace)
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup/marketplace`) {
    const marketplace = marketplaceFrom(body)
    await queueMarketplacePatch(marketplace)
    await localSettings.update({ marketplace, onboardingVersion: ONBOARDING_VERSION })
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup/previous`) {
    const config = localSettings.get()
    const step = onboardingStepOf(config)
    if (step === 'model-choice') {
      throw new ControlError('The onboarding is already on its first step')
    }
    await localSettings.update({
      onboardingStep: step === 'local-model' || config.onboardingModelMode === 'external'
        ? 'model-choice'
        : 'local-model',
    })
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup/next`) {
    const config = localSettings.get()
    const step = onboardingStepOf(config)
    if (step === 'marketplace') {
      throw new ControlError('The onboarding is already on its final step')
    }
    if (config.onboardingModelMode === 'unselected') {
      throw new ControlError('Choose a model option before continuing')
    }
    if (step === 'model-choice') {
      await localSettings.update({
        onboardingStep: config.onboardingModelMode === 'local' ? 'local-model' : 'marketplace',
      })
      forward(res, await stateReply(ctx, localSettings))
      return
    }
    if (config.onboardingModelMode === 'local') {
      await reconcile()
      const reply = await stateReply(ctx, localSettings)
      if (!runningModelIsReady(reply)) {
        throw new ControlError('The local model must be ready before continuing')
      }
      await makeRunningModelDefault(ctx, reply)
    }
    await localSettings.update({ onboardingStep: 'marketplace' })
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/inference`) {
    const enabled = enabledFrom(body)
    await localSettings.update({
      localInference: { enabled },
    })
    if (!enabled) {
      void reconcile().catch((error: unknown) => { ctx.logger.error(error) })
      forward(res, await stateReply(ctx, localSettings))
      return
    }
    await reconcile()
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/selection`) {
    const modelId = modelIdFrom(body)
    await localSettings.update({ localInference: { modelId } })
    await reconcile()
    forward(res, await stateReply(ctx, localSettings))
    return
  }
  if (url.pathname === `${API_ROOT}/setup`) {
    const mode = setupModeFrom(body)
    if (mode === 'external') {
      await localSettings.update({
        onboardingStep: 'model-choice',
        onboardingModelMode: 'external',
        localInference: { enabled: false },
      })
      void reconcile().catch((error: unknown) => { ctx.logger.error(error) })
      forward(res, await stateReply(ctx, localSettings))
      return
    }

    await localSettings.update({
      onboardingStep: 'model-choice',
      onboardingModelMode: 'local',
      localInference: {
        enabled: true,
      },
    })
    void reconcile().catch((error: unknown) => { ctx.logger.error(error) })
    const reply = await stateReply(ctx, localSettings)
    forward(res, reply)
    return
  }

  const modelId = modelIdFrom(body)
  if (url.pathname === `${API_ROOT}/download`) {
    const reply = await callBridge('/v1/models/download', 'POST', { modelId })
    if (reply.status >= 200 && reply.status < 300) {
      const config = localSettings.get()
      const state = bridgeState(await callBridge('/v1/state', 'GET'))
      const selected = state.models.find((model) => model.id === config.localInference.modelId)
      if (
        config.localInference.enabled &&
        (config.localInference.modelId === undefined ||
          (config.onboardingVersion < ONBOARDING_VERSION && selected?.installed !== true))
      ) {
        await localSettings.update({ localInference: { modelId } })
      }
      watchDownload(modelId)
    }
    forward(res, reply)
    return
  }
  if (url.pathname === `${API_ROOT}/download/cancel`) {
    forward(res, await callBridge('/v1/models/download/cancel', 'POST', { modelId }))
    return
  }
  if (url.pathname === `${API_ROOT}/llama/ensure`) {
    await localSettings.update({ localInference: { enabled: true, modelId } })
    await reconcile()
    const reply = await stateReply(ctx, localSettings)
    await makeRunningModelDefault(ctx, reply)
    forward(res, reply)
    return
  }
  json(res, 404, { error: 'not found' })
}

export function apply(ctx: Context): void {
  bridgeConfig()
  const localSettings = ctx.settings.register(LOCAL_DSH_SETTINGS, LocalDshSettingsSchema)
  let reconcileTail: Promise<void> = Promise.resolve()
  const reconcile = (): Promise<void> => {
    const next = reconcileTail.then(() => reconcileInference(ctx, localSettings))
    reconcileTail = next.catch(() => {})
    return next
  }
  const logFailure = (error: unknown): void => {
    ctx.logger.error(error)
  }
  const downloadWatches = new Map<string, AbortController>()
  const watchDownload: WatchDownload = (modelId) => {
    if (downloadWatches.has(modelId)) return
    const controller = new AbortController()
    downloadWatches.set(modelId, controller)
    void (async () => {
      while (!controller.signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        if (controller.signal.aborted) return
        const config = localSettings.get().localInference
        if (!config.enabled || config.modelId !== modelId) return
        const state = bridgeState(await callBridge('/v1/state', 'GET'))
        const model = state.models.find((candidate) => candidate.id === modelId)
        if (model?.installed === true) {
          await reconcile()
          return
        }
        if (model?.downloading !== true) return
      }
    })().catch(logFailure).finally(() => {
      downloadWatches.delete(modelId)
    })
  }

  ctx.effect(() => () => {
    for (const controller of downloadWatches.values()) controller.abort()
    downloadWatches.clear()
  }, 'local-dsh-models: stop download reconciliation')

  ctx.effect(() => localSettings.watch(() => {
    void reconcile().catch(logFailure)
    void queueMarketplacePatch(localSettings.get().marketplace).catch(logFailure)
  }), 'local-dsh-models: reconcile settings changes')

  void migrateLegacySettings(ctx, localSettings)
    .then(() => migrateOnboardingSettings(localSettings))
    .then(() => repairPendingRecommendedSelection(localSettings))
    .then(() => queueMarketplacePatch(localSettings.get().marketplace))
    .then(reconcile)
    .catch(logFailure)

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_ROOT,
    handler: async (req, res) => {
      try {
        await handle(ctx, localSettings, reconcile, watchDownload, req, res)
      } catch (error) {
        ctx.logger.error(error)
        if (!res.headersSent) {
          json(res, 500, {
            error: error instanceof Error ? error.message : String(error),
            ...(error instanceof ControlError && error.code !== undefined
              ? { code: error.code }
              : {}),
          })
        } else if (!res.writableEnded) {
          res.end()
        }
      }
    },
  }), 'local-dsh-models: same-origin control API')
}
