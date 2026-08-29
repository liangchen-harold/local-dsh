import type { ServerResponse } from 'node:http'

import {
  type BridgeReply,
  type BridgeState,
  type LlamaStatus,
  ControlError,
} from './types.ts'

export type { BridgeReply, BridgeState, LlamaStatus }
export { ControlError }

function bridgeConfig(): { url: string; token: string } {
  const url = process.env.LOCAL_DSH_CONTROL_URL
  const token = process.env.LOCAL_DSH_CONTROL_TOKEN
  if (url === undefined || token === undefined) {
    throw new Error('Local DSH control bridge is unavailable')
  }
  return { url: url.replace(/\/$/, ''), token }
}

/// 在插件启动时尽早验证 bridge 配置可用。
export function assertBridgeConfig(): void {
  bridgeConfig()
}

export async function callBridge(
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<BridgeReply> {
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

export function forward(res: ServerResponse, reply: BridgeReply): void {
  res.statusCode = reply.status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(reply.body)
}

export function bridgeState(reply: BridgeReply): BridgeState {
  if (reply.status < 200 || reply.status >= 300) {
    throw new Error(`Local DSH control bridge returned HTTP ${reply.status}`)
  }
  return JSON.parse(reply.body) as BridgeState
}

export function readyStatus(reply: BridgeReply): LlamaStatus {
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
