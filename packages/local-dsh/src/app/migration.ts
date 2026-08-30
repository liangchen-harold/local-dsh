import type { Context } from '@deepseek-ai/cordis'
import type { SettingsScope } from '../platform/dsh/settings.ts'
import { type BridgeState, bridgeState, callBridge } from '../platform/control-bridge/client.ts'
import { LOCAL_DSH_SETTINGS } from '../platform/dsh/settings.ts'
import { selectModel } from '../features/local-models/api.ts'
import { onboardingStepOf } from '../features/onboarding/settings.ts'
import { ONBOARDING_VERSION } from '../features/onboarding/types.ts'
import type { LocalDshSettings } from './types.ts'

/// 向导设置的版本迁移（跨领域：读 localInference 推断向导模式）。
export async function migrateOnboardingSettings(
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

/// 旧版 `models/local-dsh-selection.json` 的一次性迁移（跨领域流程）。
export async function migrateLegacySettings(
  ctx: Context,
  localSettings: SettingsScope<LocalDshSettings>,
): Promise<void> {
  const state = bridgeState(await callBridge('/v1/state', 'GET'))
  if (state.runtime.edition === 'lite') return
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

/// 精简版与完整版共用 DSH Home 时，清理完整版遗留的本地推理与向导状态。
export async function normalizeUnavailableLocalInference(
  localSettings: SettingsScope<LocalDshSettings>,
  bridge?: BridgeState,
): Promise<void> {
  const state = bridge ?? bridgeState(await callBridge('/v1/state', 'GET'))
  if (state.runtime.edition === 'full') return
  const config = localSettings.get()
  const update: Partial<LocalDshSettings> = {}
  if (config.localInference.enabled) {
    update.localInference = { ...config.localInference, enabled: false }
  }
  if (config.onboardingVersion < ONBOARDING_VERSION) {
    update.onboardingModelMode = 'external'
    update.onboardingStep = 'marketplace'
  } else if (config.onboardingModelMode === 'local') {
    update.onboardingModelMode = 'external'
  }
  if (Object.keys(update).length > 0) await localSettings.update(update)
}

/// 修复"推荐模型尚未安装但已唯一安装其他模型"的向导状态（跨领域流程）。
export async function repairPendingRecommendedSelection(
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
  if (state.runtime.edition === 'lite') return
  const selected = state.models.find((model) => model.id === config.localInference.modelId)
  const installed = state.models.filter((model) => model.installed)
  if (
    config.localInference.modelId === state.hardware.recommendedModelId &&
    selected?.installed !== true &&
    installed.length === 1
  ) {
    await selectModel(localSettings, installed[0].id)
  }
}
