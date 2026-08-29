use std::{fs, path::Path};

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StartupLocale {
    Zh,
    En,
}

#[derive(Default, Deserialize)]
struct SettingsDocument {
    #[serde(default)]
    locale: LocaleSettings,
}

#[derive(Default, Deserialize)]
struct LocaleSettings {
    preference: Option<String>,
}

pub fn read_dsh_locale() -> Option<StartupLocale> {
    let settings = crate::platform::dsh::home::dsh_home()
        .ok()?
        .join("settings.yaml");
    read_locale(&settings)
}

fn read_locale(path: &Path) -> Option<StartupLocale> {
    let contents = fs::read_to_string(path).ok()?;
    parse_locale(&contents)
}

fn parse_locale(contents: &str) -> Option<StartupLocale> {
    let settings: SettingsDocument = serde_yaml_ng::from_str(contents).ok()?;
    match settings.locale.preference.as_deref() {
        Some("zh") => Some(StartupLocale::Zh),
        Some("en") => Some(StartupLocale::En),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{StartupLocale, parse_locale};

    #[test]
    fn reads_dsh_locale_preference_without_rejecting_other_settings() {
        let settings = r#"
locale:
  preference: zh
ui-theme:
  preference: dark
"#;

        assert_eq!(parse_locale(settings), Some(StartupLocale::Zh));
    }

    #[test]
    fn accepts_english_preference() {
        assert_eq!(
            parse_locale("locale:\n  preference: en\n"),
            Some(StartupLocale::En)
        );
    }

    #[test]
    fn leaves_missing_or_unknown_preferences_to_the_browser() {
        assert_eq!(parse_locale("{}\n"), None);
        assert_eq!(parse_locale("locale:\n  preference: fr\n"), None);
        assert_eq!(parse_locale("locale: [\n"), None);
    }
}
