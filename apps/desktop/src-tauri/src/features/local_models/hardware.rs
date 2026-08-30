use std::collections::BTreeMap;

#[cfg(target_os = "macos")]
use std::sync::OnceLock;
#[cfg(target_os = "macos")]
use sysinfo::System;

use super::{
    catalog::HardwareRecommendation,
    types::{Catalog, HardwareProfile, ModelRuntimeProfile},
};

pub(crate) struct HardwareResolution {
    pub(crate) recommendation: HardwareRecommendation,
    pub(crate) known: bool,
    pub(crate) recommended_model_id: Option<String>,
    pub(crate) model_profiles: BTreeMap<String, ModelRuntimeProfile>,
    pub(crate) minimum_capacity_by_model: BTreeMap<String, u64>,
}

impl super::types::HardwareMatrix {
    pub(crate) fn profile(&self, platform: &str, backend: &str) -> Option<&HardwareProfile> {
        match platform {
            "macos" => self.macos.get(backend),
            "windows" => self.windows.get(backend),
            "linux" => self.linux.get(backend),
            _ => None,
        }
    }

    pub(crate) fn profiles(&self) -> impl Iterator<Item = (&str, &str, &HardwareProfile)> {
        self.macos
            .iter()
            .map(|(backend, profile)| ("macos", backend.as_str(), profile))
            .chain(
                self.windows
                    .iter()
                    .map(|(backend, profile)| ("windows", backend.as_str(), profile)),
            )
            .chain(
                self.linux
                    .iter()
                    .map(|(backend, profile)| ("linux", backend.as_str(), profile)),
            )
    }
}

fn current_hardware() -> (&'static str, Option<&'static str>, Option<u64>) {
    #[cfg(target_os = "macos")]
    {
        static CAPACITY_GIB: OnceLock<u64> = OnceLock::new();
        const GIB: u64 = 1024 * 1024 * 1024;
        let capacity_gib = *CAPACITY_GIB.get_or_init(|| {
            let mut system = System::new();
            system.refresh_memory();
            system.total_memory().saturating_add(GIB / 2) / GIB
        });
        return ("macos", Some("metal"), Some(capacity_gib));
    }

    #[cfg(target_os = "windows")]
    {
        return ("windows", None, None);
    }

    #[cfg(target_os = "linux")]
    {
        return ("linux", None, None);
    }

    #[allow(unreachable_code)]
    (std::env::consts::OS, None, None)
}

pub(crate) fn resolve_hardware(catalog: &Catalog) -> HardwareResolution {
    let (platform, backend, capacity_gib) = current_hardware();
    resolve_hardware_for(catalog, platform, backend, capacity_gib)
}

pub(crate) fn resolve_hardware_for(
    catalog: &Catalog,
    platform: &str,
    backend: Option<&str>,
    capacity_gib: Option<u64>,
) -> HardwareResolution {
    let profile = backend.and_then(|backend| catalog.hardware_matrix.profile(platform, backend));
    let selected_tier = profile.and_then(|profile| {
        capacity_gib.and_then(|capacity| {
            profile
                .tiers
                .iter()
                .filter(|tier| tier.min_capacity_gib <= capacity)
                .max_by_key(|tier| tier.min_capacity_gib)
        })
    });
    let minimum_capacity_by_model = profile
        .into_iter()
        .flat_map(|profile| &profile.tiers)
        .flat_map(|tier| {
            tier.models
                .keys()
                .map(move |model_id| (model_id.clone(), tier.min_capacity_gib))
        })
        .fold(
            BTreeMap::<String, u64>::new(),
            |mut result, (model_id, capacity)| {
                result
                    .entry(model_id)
                    .and_modify(|current| *current = (*current).min(capacity))
                    .or_insert(capacity);
                result
            },
        );
    let recommended_model_id = selected_tier.map(|tier| tier.recommended_model_id.clone());
    let model_profiles = selected_tier
        .map(|tier| tier.models.clone())
        .unwrap_or_default();
    HardwareResolution {
        recommendation: HardwareRecommendation {
            platform: platform.into(),
            backend: backend.map(str::to_owned),
            capacity_metric: profile.map(|profile| profile.capacity_metric),
            capacity_gib,
            recommended_model_id: recommended_model_id.clone(),
        },
        known: profile.is_some_and(|profile| !profile.tiers.is_empty()) && capacity_gib.is_some(),
        recommended_model_id,
        model_profiles,
        minimum_capacity_by_model,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::local_models::catalog::catalog;

    #[test]
    fn macos_hardware_matrix_selects_model_specific_profiles() {
        let catalog = catalog().expect("parse embedded model catalog");

        let eight = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(8));
        assert!(eight.known);
        assert_eq!(
            eight.recommended_model_id.as_deref(),
            Some("qwen3.5-4b-q4-k-m")
        );
        assert_eq!(
            eight
                .model_profiles
                .get("qwen3.5-4b-q4-k-m")
                .map(|profile| profile.context_window),
            Some(65_536)
        );
        assert!(!eight.model_profiles.contains_key("qwen3.5-9b-q4-k-m"));

        let sixteen = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(16));
        assert_eq!(
            sixteen.recommended_model_id.as_deref(),
            Some("qwen3.5-9b-q4-k-m")
        );
        assert_eq!(
            sixteen
                .model_profiles
                .get("qwen3.5-9b-q4-k-m")
                .map(|profile| profile.context_window),
            Some(131_072)
        );
        assert_eq!(
            sixteen
                .minimum_capacity_by_model
                .get("qwen3.8-27b-ud-q4-k-m"),
            Some(&32)
        );

        let thirty_two = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(32));
        assert_eq!(
            thirty_two
                .model_profiles
                .get("qwen3.8-27b-ud-q4-k-m")
                .map(|profile| profile.context_window),
            Some(65_536)
        );

        let forty_eight = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(48));
        assert_eq!(
            forty_eight
                .model_profiles
                .get("qwen3.8-27b-ud-q4-k-m")
                .map(|profile| profile.context_window),
            Some(262_144)
        );
    }

    #[test]
    fn unmeasured_cuda_matrix_stays_unknown() {
        let catalog = catalog().expect("parse embedded model catalog");
        for platform in ["windows", "linux"] {
            let resolution = resolve_hardware_for(&catalog, platform, Some("cuda"), Some(24));
            assert!(!resolution.known);
            assert!(resolution.recommended_model_id.is_none());
            assert!(resolution.model_profiles.is_empty());
        }
    }
}
