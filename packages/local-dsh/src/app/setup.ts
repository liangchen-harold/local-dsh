import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-host-webserver'

import { registerLogExport } from '../features/diagnostics/logExport.ts'
import {
  API_ROOT,
  handle,
  json,
} from './api.ts'
import { LOCAL_DSH_SETTINGS, LocalDshSettingsSchema } from './settings.ts'
import {
  migrateLegacySettings,
  migrateOnboardingSettings,
  normalizeUnavailableLocalInference,
  repairPendingRecommendedSelection,
} from './migration.ts'
import { type Reconcile, type WatchDownload } from '../features/local-models/api.ts'
import { reconcileInference } from '../features/local-models/provider.ts'
import { queueMarketplaceSync } from '../features/marketplace/settings.ts'
import { assertBridgeConfig, bridgeState, callBridge } from '../platform/control-bridge/client.ts'
import { ControlError } from '../platform/control-bridge/types.ts'

export const name = 'local-dsh-models'
export const inject = ['webServer', 'settings', 'agentDefaultModel']

export function apply(ctx: Context): void {
  registerLogExport(ctx)
  assertBridgeConfig()
  const localSettings = ctx.settings.register(LOCAL_DSH_SETTINGS, LocalDshSettingsSchema)
  let reconcileTail: Promise<void> = Promise.resolve()
  const reconcile: Reconcile = (): Promise<void> => {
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
    void queueMarketplaceSync(localSettings.get().marketplace).catch(logFailure)
  }), 'local-dsh-models: reconcile settings changes')

  void migrateLegacySettings(ctx, localSettings)
    .then(() => migrateOnboardingSettings(localSettings))
    .then(() => normalizeUnavailableLocalInference(localSettings))
    .then(() => repairPendingRecommendedSelection(localSettings))
    .then(() => queueMarketplaceSync(localSettings.get().marketplace))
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
          json(res, error instanceof ControlError && error.code === 'local_inference_unavailable' ? 409 : 500, {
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
