/// 跨 feature 聚合类型（聚合 Settings）由 `app` 持有。
/// 各 feature 只持有自己的类型，并通过最小字段接口约束使用聚合设置。
/// （聚合 API DTO 不再需要：各页面使用自己的状态投影类型。）

import type { LocalInferenceSettings } from '../features/local-models/types.ts'
import type { OnboardingSettings } from '../features/onboarding/types.ts'
import type { Marketplace } from '../features/marketplace/types.ts'

/// `local-dsh` settings namespace 的完整文档结构（聚合）。
export interface LocalDshSettings extends OnboardingSettings {
  marketplace: Marketplace
  localInference: LocalInferenceSettings
}
