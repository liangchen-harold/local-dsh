use serde::Serialize;

use crate::platform::dsh::types::DshRecovery;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginLoadFailure {
    pub entry_id: String,
    pub package_name: String,
    pub reason: String,
}

impl From<PluginLoadFailure> for DshRecovery {
    fn from(failure: PluginLoadFailure) -> Self {
        Self {
            entry_id: failure.entry_id,
            package_name: failure.package_name,
            reason: failure.reason,
        }
    }
}

/// Reads a plugin-specific startup failure from one DSH launch attempt.
///
/// DSH can fail while resolving a profile bundle, before its Cordis loader
/// starts, or while importing a loader entry. In both cases the package name is
/// sufficient for the standard `dsh plugin remove` recovery command.
pub fn detect_plugin_load_failure(log: &str) -> Option<PluginLoadFailure> {
    log.lines().rev().find_map(|line| {
        parse_loader_import_failure(line).or_else(|| parse_bundle_resolution_failure(line))
    })
}

fn parse_loader_import_failure(line: &str) -> Option<PluginLoadFailure> {
    let marker = "failed to import loader entry ";
    // DSH wraps loader errors in a larger message. The last occurrence is the
    // leaf loader entry, which is the plugin package we can safely pass to the
    // standard `dsh plugin remove` command.
    let source = &line[line.rfind(marker)? + marker.len()..];
    let (entry_id, rest) = source.split_once(" (")?;
    let (package_name, reason) = rest.split_once("): ")?;
    let entry_id = entry_id.trim();
    let package_name = package_name.trim();
    let reason = reason.trim();
    if entry_id.is_empty() || reason.is_empty() || !is_package_name(package_name) {
        return None;
    }
    Some(PluginLoadFailure {
        entry_id: entry_id.into(),
        package_name: package_name.into(),
        reason: reason.into(),
    })
}

fn parse_bundle_resolution_failure(line: &str) -> Option<PluginLoadFailure> {
    let marker = "cannot resolve profile bundle \"";
    let source = &line[line.rfind(marker)? + marker.len()..];
    let (package_name, detail) = source.split_once('"')?;
    let package_name = package_name.trim();
    if !detail.starts_with(" from ") || !is_package_name(package_name) {
        return None;
    }
    Some(PluginLoadFailure {
        entry_id: package_name.into(),
        package_name: package_name.into(),
        reason: format!("cannot resolve profile bundle \"{package_name}\"{detail}"),
    })
}

fn is_package_name(value: &str) -> bool {
    if let Some(scoped) = value.strip_prefix('@') {
        let Some((scope, name)) = scoped.split_once('/') else {
            return false;
        };
        is_package_part(scope) && is_package_part(name)
    } else {
        is_package_part(value)
    }
}

fn is_package_part(value: &str) -> bool {
    value
        .bytes()
        .next()
        .is_some_and(|byte| byte.is_ascii_alphanumeric())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::detect_plugin_load_failure;

    #[test]
    fn reads_the_innermost_loader_import_failure() {
        let log = r#"
Error: dsh: plugin tree failed to load: failed to apply loader entry include (cordis:include): failed to import loader entry context-dashboard (dsh-context): Cannot find module 'dsh-context/lib/index.js'
"#;

        assert_eq!(
            detect_plugin_load_failure(log).map(|failure| (
                failure.entry_id,
                failure.package_name,
                failure.reason,
            )),
            Some((
                "context-dashboard".into(),
                "dsh-context".into(),
                "Cannot find module 'dsh-context/lib/index.js'".into(),
            )),
        );
    }

    #[test]
    fn ignores_non_package_loader_names() {
        assert!(
            detect_plugin_load_failure(
                "failed to import loader entry invalid (--reporter): an error"
            )
            .is_none()
        );
    }

    #[test]
    fn accepts_scoped_package_names() {
        assert_eq!(
            detect_plugin_load_failure(
                "failed to import loader entry local (@acme/example-plugin): module missing"
            )
            .map(|failure| failure.package_name),
            Some("@acme/example-plugin".into()),
        );
    }

    #[test]
    fn reads_profile_bundle_resolution_failure() {
        let log = r#"
Error: dsh: cannot resolve profile bundle "dsh-context" from the dsh installation or /tmp/dsh5/profiles/local-dsh; run 'dsh plugin --profile local-dsh install' if its dependency is not installed
"#;

        assert_eq!(
            detect_plugin_load_failure(log).map(|failure| (
                failure.entry_id,
                failure.package_name,
                failure.reason,
            )),
            Some((
                "dsh-context".into(),
                "dsh-context".into(),
                "cannot resolve profile bundle \"dsh-context\" from the dsh installation or /tmp/dsh5/profiles/local-dsh; run 'dsh plugin --profile local-dsh install' if its dependency is not installed".into(),
            )),
        );
    }
}
