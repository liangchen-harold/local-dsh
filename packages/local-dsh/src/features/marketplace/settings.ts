import z from '@deepseek-ai/schemastery'
import type { SettingsScope } from '../../platform/dsh/settings.ts'
import { callBridge } from '../../platform/control-bridge/client.ts'
import type { Marketplace } from './types.ts'

/// marketplace 在聚合设置中持有的字段 schema（由 `app/settings.ts` 组装）。
export const marketplaceFields = {
  marketplace: z.union(['none', 'dshmarket', 'dsh-fish']).default('none'),
}

/// 市场操作所需的聚合设置最小契约。
export interface MarketplaceSettingsScope {
  marketplace: Marketplace
}

export function marketplaceFrom(body: Record<string, unknown>): Marketplace {
  if (body.marketplace === 'none' || body.marketplace === 'dshmarket' || body.marketplace === 'dsh-fish') {
    return body.marketplace
  }
  throw new Error('marketplace is invalid')
}

/// 保存用户选择：更新 DSH Settings（事实来源）并调用 Rust 对齐 patch。
export async function saveMarketplace<T extends MarketplaceSettingsScope>(
  localSettings: SettingsScope<T>,
  marketplace: Marketplace,
): Promise<void> {
  await localSettings.update({ marketplace })
  await queueMarketplaceSync(marketplace)
}

let marketplaceSyncTail: Promise<void> = Promise.resolve()

export function queueMarketplaceSync(marketplace: Marketplace): Promise<void> {
  const next = marketplaceSyncTail.then(() => synchronizeMarketplace(marketplace))
  marketplaceSyncTail = next.catch(() => {})
  return next
}

/// Marketplace patch 的唯一实现位于 Rust 侧（`/v1/marketplace`）；TS 只把
/// DSH Settings 中的选择通过 Control Bridge 传给 Rust 完成对齐。
async function synchronizeMarketplace(marketplace: Marketplace): Promise<void> {
  const reply = await callBridge('/v1/marketplace', 'POST', { marketplace })
  if (reply.status < 200 || reply.status >= 300) {
    throw new Error(`Local DSH failed to apply marketplace selection: HTTP ${reply.status}`)
  }
}
