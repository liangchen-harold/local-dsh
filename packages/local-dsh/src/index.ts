import type { IncomingMessage, ServerResponse } from 'node:http'

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { settingsNamespace } from '@deepseek-ai/dsh-settings'

const API_ROOT = '/api/local-models'
const PROVIDER_ID = 'local-llama'
const LOCAL_API_KEY_ENV = 'LOCAL_DSH_LLAMA_API_KEY'
const LLM_SETTINGS = settingsNamespace('llm-pi-ai')
const MAX_BODY_BYTES = 64 * 1024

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

interface BridgeState {
  models: unknown[]
  hardware: {
    platform: string
    backend?: string
    capacityMetric?: 'unifiedMemoryGiB' | 'dedicatedVramGiB'
    capacityGiB?: number
    recommendedModelId?: string
  }
  llama: LlamaStatus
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
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value)) {
    throw new Error('modelId is invalid')
  }
  return value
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

function readyStatus(reply: BridgeReply): LlamaStatus {
  if (reply.status < 200 || reply.status >= 300) {
    throw new Error(`Local DSH Service failed to start: HTTP ${reply.status}`)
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
  if (JSON.stringify(settings?.providers?.[PROVIDER_ID]) !== JSON.stringify(provider)) {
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
  const selection = ctx.agentDefaultModel.currentSelection()
  if (selection.provider !== PROVIDER_ID || selection.model !== model) {
    await ctx.agentDefaultModel.saveSelection({ provider: PROVIDER_ID, model })
  }
}

async function synchronizeState(ctx: Context, reply: BridgeReply): Promise<BridgeReply> {
  if (reply.status < 200 || reply.status >= 300) return reply
  const state = JSON.parse(reply.body) as BridgeState
  let providerReady = false
  if (state.llama.state === 'ready') {
    await activateModel(ctx, readyStatus({ status: 200, body: JSON.stringify(state.llama) }))
    providerReady = true
  }
  return {
    status: reply.status,
    body: JSON.stringify({ ...state, providerReady }),
  }
}

async function handle(ctx: Context, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://local-dsh.invalid')
  if (req.method === 'GET' && url.pathname === `${API_ROOT}/state`) {
    forward(res, await synchronizeState(ctx, await callBridge('/v1/state', 'GET')))
    return
  }

  if (req.method !== 'POST') {
    json(res, 405, { error: 'method not allowed' })
    return
  }

  const body = await readJson(req)
  const modelId = modelIdFrom(body)
  if (url.pathname === `${API_ROOT}/download`) {
    forward(res, await callBridge('/v1/models/download', 'POST', { modelId }))
    return
  }
  if (url.pathname === `${API_ROOT}/download/cancel`) {
    forward(res, await callBridge('/v1/models/download/cancel', 'POST', { modelId }))
    return
  }
  if (url.pathname === `${API_ROOT}/llama/ensure`) {
    const reply = await callBridge('/v1/llama/ensure', 'POST', { modelId })
    const status = readyStatus(reply)
    await activateModel(ctx, status)
    forward(res, reply)
    return
  }
  json(res, 404, { error: 'not found' })
}

export function apply(ctx: Context): void {
  bridgeConfig()
  void callBridge('/v1/state', 'GET')
    .then((reply) => synchronizeState(ctx, reply))
    .catch((error: unknown) => { ctx.logger.error(error) })
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_ROOT,
    handler: async (req, res) => {
      try {
        await handle(ctx, req, res)
      } catch (error) {
        ctx.logger.error(error)
        if (!res.headersSent) {
          json(res, 500, { error: error instanceof Error ? error.message : String(error) })
        } else if (!res.writableEnded) {
          res.end()
        }
      }
    },
  }), 'local-dsh-models: same-origin control API')
}
