import z from '@deepseek-ai/schemastery'
import type { SettingsScope } from '../../platform/dsh/settings.ts'
import { ControlError } from '../../platform/control-bridge/types.ts'
import { ONBOARDING_VERSION, type OnboardingSettings, type OnboardingStep } from './types.ts'

/// onboarding 在聚合设置中持有的字段 schema（由 `app/settings.ts` 组装）。
export const onboardingFields = {
  onboardingVersion: z.number().step(1).min(0).default(0),
  onboardingStep: z.union(['model-choice', 'local-model', 'marketplace', 'model']).default('model-choice'),
  onboardingModelMode: z.union(['unselected', 'local', 'external']).default('unselected'),
}

export function onboardingStepOf(config: OnboardingSettings): OnboardingStep {
  // Version 1 completed the former, model-only flow. Keep those users on the
  // newly added marketplace step until their persisted setting is migrated.
  if (config.onboardingVersion === ONBOARDING_VERSION - 1) return 'marketplace'
  if (config.onboardingStep === 'model') {
    return config.onboardingModelMode === 'local' ? 'local-model' : 'model-choice'
  }
  return config.onboardingStep
}

export function setupModeFrom(body: Record<string, unknown>): 'local' | 'external' {
  if (body.mode !== 'local' && body.mode !== 'external') {
    throw new Error('mode must be local or external')
  }
  return body.mode
}

/// 计算下一步骤；向导尚未选择模型模式时返回 `undefined`。
export function nextStepOf(config: OnboardingSettings): OnboardingStep | undefined {
  if (config.onboardingModelMode === 'unselected') return undefined
  if (onboardingStepOf(config) === 'model-choice') {
    return config.onboardingModelMode === 'local' ? 'local-model' : 'marketplace'
  }
  return 'marketplace'
}

export async function goPrevious(localSettings: SettingsScope<OnboardingSettings>): Promise<void> {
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
}

export async function completeMarketplaceStep(
  localSettings: SettingsScope<OnboardingSettings>,
): Promise<void> {
  await localSettings.update({ onboardingVersion: ONBOARDING_VERSION })
}
