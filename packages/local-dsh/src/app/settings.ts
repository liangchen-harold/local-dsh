import z from '@deepseek-ai/schemastery'

import { localInferenceFields } from '../features/local-models/settings.ts'
import { onboardingFields } from '../features/onboarding/settings.ts'
import { marketplaceFields } from '../features/marketplace/settings.ts'
import type { LocalDshSettings } from './types.ts'

export { LOCAL_DSH_SETTINGS } from '../platform/dsh/settings.ts'

/// `local-dsh` settings namespace 的聚合 schema，由各 feature 的字段 schema 组装。
export const LocalDshSettingsSchema: z<LocalDshSettings> = z.object({
  ...onboardingFields,
  ...marketplaceFields,
  ...localInferenceFields,
})
