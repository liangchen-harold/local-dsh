export type OnboardingStep = 'model-choice' | 'local-model' | 'marketplace'
export type StoredOnboardingStep = OnboardingStep | 'model'
export type OnboardingModelMode = 'unselected' | 'local' | 'external'

export const ONBOARDING_VERSION = 2

/// 向导在聚合设置中持有的字段子集。
export interface OnboardingSettings {
  onboardingVersion: number
  onboardingStep: StoredOnboardingStep
  onboardingModelMode: OnboardingModelMode
}
