use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    sync::atomic::{AtomicU64, Ordering},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::error::{AppError, AppResult};

use super::home::dsh_home;
use crate::platform::runtime::{InstalledRuntime, safe_join};

/// 串行化 `cordis.patch.yml` 的读改写：Control Bridge 按请求并发线程处理，
/// 仅靠 TS 队列不能保证 Rust 接口串行。
static MARKETPLACE_PATCH_LOCK: Mutex<()> = Mutex::new(());
static MARKETPLACE_PATCH_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 固定市场枚举。协议枚举必须向后兼容已有设置（`none`、`dshmarket`、`dsh-fish`）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub enum Marketplace {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "dshmarket")]
    DshMarket,
    #[serde(rename = "dsh-fish")]
    DshFish,
}

/// 准备并维护标准 `local-dsh` profile：package.json、受管 bundle 链接、
/// workspace 与 marketplace patch bootstrap。
pub fn ensure_desktop_profile(runtime: &InstalledRuntime) -> AppResult<()> {
    const LEGACY_BUNDLE: &str = "@local-dsh/dsh-local-model";
    const LOCAL_DSH_BUNDLE: &str = "@local-dsh/local-dsh";
    const RUNTIME_PROFILE_MODULES: [&str; 2] = ["@dsh-fish/hub", "dshmarket"];
    const REQUIRED_BUNDLES: [&str; 5] = [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@dsh-fish/hub",
        "dshmarket",
        LOCAL_DSH_BUNDLE,
    ];

    let directory = dsh_home()?.join("profiles").join("local-dsh");
    fs::create_dir_all(&directory)
        .map_err(|error| AppError::io("create Local DSH profile", &directory, error))?;
    let package_path = directory.join("package.json");
    let mut package = if package_path.is_file() {
        let data = fs::read(&package_path)
            .map_err(|error| AppError::io("read Local DSH profile", &package_path, error))?;
        serde_json::from_slice::<Value>(&data)?
    } else {
        json!({
            "name": "dsh-profile-local-dsh",
            "private": true,
            "dependencies": {},
            "dsh": { "profile": { "bundles": [] } },
        })
    };
    let root = package.as_object_mut().ok_or_else(|| {
        AppError::Message("Local DSH profile package.json must be an object".into())
    })?;
    root.entry("name")
        .or_insert_with(|| Value::String("dsh-profile-local-dsh".into()));
    root.entry("private").or_insert(Value::Bool(true));
    let dependencies = root
        .entry("dependencies")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| {
            AppError::Message("Local DSH profile dependencies must be an object".into())
        })?;
    dependencies.remove(LEGACY_BUNDLE);
    dependencies.remove(LOCAL_DSH_BUNDLE);
    root.insert(
        "localDsh".to_owned(),
        json!({ "managed": true, "schemaVersion": 1 }),
    );
    let dsh = root
        .entry("dsh")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| AppError::Message("Local DSH profile dsh field must be an object".into()))?;
    let profile = dsh
        .entry("profile")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| AppError::Message("Local DSH profile manifest must be an object".into()))?;
    let existing = profile
        .get("bundles")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut bundles: Vec<Value> = REQUIRED_BUNDLES
        .iter()
        .map(|name| Value::String((*name).into()))
        .collect();
    for bundle in existing {
        if bundle
            .as_str()
            .is_some_and(|name| name != LEGACY_BUNDLE && !REQUIRED_BUNDLES.contains(&name))
        {
            bundles.push(bundle);
        }
    }
    profile.insert("bundles".to_owned(), Value::Array(bundles));
    write_json_atomically(&package_path, &package)?;

    let patch = directory.join("cordis.patch.yml");
    ensure_marketplace_patch(&patch)?;
    remove_legacy_profile_plugin(&directory)?;
    let local_plugin_source = match development_plugin_source() {
        Some(source) => source,
        None => safe_join(&runtime.root, &runtime.manifest.entries.local_dsh_plugin)?,
    };
    ensure_runtime_profile_module(runtime, LOCAL_DSH_BUNDLE, &local_plugin_source, true)?;
    for package in RUNTIME_PROFILE_MODULES {
        let source = safe_join(&runtime.root, &format!("lib/node_modules/{package}"))?;
        ensure_runtime_profile_module(runtime, package, &source, false)?;
    }
    let workspace = directory.join("pnpm-workspace.yaml");
    if !workspace.exists() {
        fs::write(
            &workspace,
            "packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n",
        )
        .map_err(|error| AppError::io("create Local DSH profile workspace", &workspace, error))?;
    }
    Ok(())
}

fn ensure_runtime_profile_module(
    runtime: &InstalledRuntime,
    package: &str,
    source: &Path,
    replace_non_runtime_link: bool,
) -> AppResult<()> {
    if !source.join("package.json").is_file() {
        return Err(AppError::Message(format!(
            "embedded runtime module is missing its package.json: {}",
            source.display()
        )));
    }
    let modules = dsh_home()?.join("profiles").join("node_modules");
    let destination = modules.join(package);
    let parent = destination.parent().ok_or_else(|| {
        AppError::Message(format!(
            "resolve profile module parent for package {package}"
        ))
    })?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::io("create Local DSH module fallback", parent, error))?;

    match fs::symlink_metadata(&destination) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            let target = fs::read_link(&destination).map_err(|error| {
                AppError::io("read Local DSH module fallback", &destination, error)
            })?;
            if target == source {
                return Ok(());
            }
            let runtime_directory = runtime.root.parent().ok_or_else(|| {
                AppError::Message(format!(
                    "resolve embedded runtime directory for module {package}"
                ))
            })?;
            if !replace_non_runtime_link && !target.starts_with(runtime_directory) {
                return Ok(());
            }
        }
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            return Err(AppError::io(
                "inspect Local DSH module fallback",
                &destination,
                error,
            ));
        }
    }

    let temporary = destination.with_extension(format!("link-{}", std::process::id()));
    if temporary.exists() {
        return Err(AppError::Message(format!(
            "Local DSH module fallback temporary path already exists: {}",
            temporary.display()
        )));
    }
    create_directory_link(source, &temporary)
        .map_err(|error| AppError::io("create Local DSH module fallback", &temporary, error))?;
    #[cfg(windows)]
    if fs::symlink_metadata(&destination).is_ok() {
        fs::remove_file(&destination).map_err(|error| {
            AppError::io("replace Local DSH module fallback", &destination, error)
        })?;
    }
    fs::rename(&temporary, &destination)
        .map_err(|error| AppError::io("install Local DSH module fallback", &destination, error))?;
    Ok(())
}

fn remove_legacy_profile_plugin(profile: &Path) -> AppResult<()> {
    let scope = profile.join("node_modules").join("@local-dsh");
    for legacy_name in ["dsh-local-model", ".ignored_dsh-local-model"] {
        let legacy = scope.join(legacy_name);
        remove_directory_entry(&legacy).map_err(|error| {
            AppError::io("remove legacy Local DSH profile plugin", &legacy, error)
        })?;
    }

    let destination = scope.join("local-dsh");
    match fs::symlink_metadata(&destination) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(AppError::io(
            "inspect legacy Local DSH profile plugin",
            &destination,
            error,
        )),
        Ok(_) if destination.join(".local-dsh-runtime").is_file() => {
            remove_directory_entry(&destination).map_err(|error| {
                AppError::io(
                    "remove legacy Local DSH profile plugin",
                    &destination,
                    error,
                )
            })
        }
        Ok(_) => Err(AppError::Message(format!(
            "refusing to replace unmanaged Local DSH profile plugin: {}",
            destination.display()
        ))),
    }
}

const MARKETPLACE_PATCH_START: &str = "# Local DSH marketplace selection (managed)";
const MARKETPLACE_PATCH_END: &str = "# End Local DSH marketplace selection";

fn marketplace_patch(marketplace: Marketplace) -> String {
    let hub_disabled = marketplace != Marketplace::DshFish;
    let market_disabled = marketplace != Marketplace::DshMarket;
    format!(
        "{MARKETPLACE_PATCH_START}\n- id: hub\n  disabled: {hub_disabled}\n- id: dsh-market\n  disabled: {market_disabled}\n{MARKETPLACE_PATCH_END}\n"
    )
}

/// 应用市场选择的唯一 Rust 实现：改写 `cordis.patch.yml` 的受管 block，
/// 保留 block 之外的用户内容；block 缺失时创建。原子写入。
pub fn set_marketplace(marketplace: Marketplace) -> AppResult<()> {
    let path = dsh_home()?
        .join("profiles")
        .join("local-dsh")
        .join("cordis.patch.yml");
    set_marketplace_at(&path, marketplace)
}

fn set_marketplace_at(path: &Path, marketplace: Marketplace) -> AppResult<()> {
    let _guard = MARKETPLACE_PATCH_LOCK
        .lock()
        .expect("marketplace patch lock poisoned");
    let current = match fs::read_to_string(path) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(AppError::io("read Local DSH profile patch", path, error)),
    };
    let block = marketplace_patch(marketplace);
    let start = current.find(MARKETPLACE_PATCH_START);
    let end = current.find(MARKETPLACE_PATCH_END);
    if start.is_some() != end.is_some() {
        // 只存在一个 managed marker：文件损坏，不应追加第二个 block 掩盖问题。
        return Err(AppError::Message(
            "Local DSH marketplace patch markers are incomplete".into(),
        ));
    }
    let next = if let (Some(start), Some(end)) = (start, end) {
        if end < start {
            return Err(AppError::Message(
                "Local DSH marketplace patch markers are out of order".into(),
            ));
        }
        let after = end + MARKETPLACE_PATCH_END.len();
        let before_text = current[..start].trim_end();
        let after_text = current[after..].trim_start();
        let mut next = String::new();
        next.push_str(before_text);
        if !before_text.is_empty() {
            next.push_str("\n\n");
        }
        next.push_str(&block);
        if !after_text.is_empty() {
            next.push('\n');
            next.push_str(after_text);
        }
        next
    } else {
        let base = if current.trim() == "[]" {
            ""
        } else {
            current.trim_end()
        };
        let mut next = String::new();
        next.push_str(base);
        if !base.is_empty() {
            next.push_str("\n\n");
        }
        next.push_str(&block);
        next
    };
    if next == current {
        return Ok(());
    }
    write_patch_atomically(path, &next)
}

fn write_patch_atomically(path: &Path, contents: &str) -> AppResult<()> {
    // 唯一临时文件名（pid + 计数器），避免并发写入覆盖彼此的 part 文件。
    let temporary = path.with_extension(format!(
        "yml.part-{}-{}",
        std::process::id(),
        MARKETPLACE_PATCH_COUNTER.fetch_add(1, Ordering::Relaxed),
    ));
    fs::write(&temporary, contents)
        .map_err(|error| AppError::io("write Local DSH profile patch", &temporary, error))?;
    #[cfg(windows)]
    if path.exists() {
        fs::remove_file(path)
            .map_err(|error| AppError::io("replace Local DSH profile patch", path, error))?;
    }
    fs::rename(&temporary, path)
        .map_err(|error| AppError::io("install Local DSH profile patch", path, error))?;
    Ok(())
}

/// 确保 `cordis.patch.yml` 中存在受管的 marketplace block。
///
/// 文件缺失时创建“所有市场均禁用”的安全默认值；已有 managed block 原样保留；
/// block 之外的用户内容保留。
fn ensure_marketplace_patch(path: &Path) -> AppResult<()> {
    let current = match fs::read_to_string(path) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(AppError::io("read Local DSH profile patch", path, error)),
    };
    if current.contains(MARKETPLACE_PATCH_START) && current.contains(MARKETPLACE_PATCH_END) {
        return Ok(());
    }
    set_marketplace_at(path, Marketplace::None)
}

#[cfg(debug_assertions)]
fn development_plugin_source() -> Option<PathBuf> {
    std::env::var_os("LOCAL_DSH_PLUGIN_DEV_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

#[cfg(not(debug_assertions))]
fn development_plugin_source() -> Option<PathBuf> {
    None
}

fn remove_directory_entry(path: &Path) -> std::io::Result<()> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if metadata.file_type().is_symlink() || metadata.is_file() {
        fs::remove_file(path)
    } else if metadata.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(unix)]
fn create_directory_link(source: &Path, destination: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(source, destination)
}

#[cfg(windows)]
fn create_directory_link(source: &Path, destination: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(source, destination)
}

fn write_json_atomically(path: &Path, value: &Value) -> AppResult<()> {
    let temporary = path.with_extension("json.part");
    let mut data = serde_json::to_vec_pretty(value)?;
    data.push(b'\n');
    if fs::read(path).is_ok_and(|current| current == data) {
        return Ok(());
    }
    fs::write(&temporary, data)
        .map_err(|error| AppError::io("write Local DSH profile", &temporary, error))?;
    #[cfg(windows)]
    if path.exists() {
        fs::remove_file(path)
            .map_err(|error| AppError::io("replace Local DSH profile", path, error))?;
    }
    fs::rename(&temporary, path)
        .map_err(|error| AppError::io("install Local DSH profile", path, error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_patch_dir(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "local-dsh-marketplace-patch-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ))
    }

    #[test]
    fn creates_disabled_block_when_file_missing() {
        let directory = temp_patch_dir("missing");
        fs::create_dir_all(&directory).expect("create test directory");
        let path = directory.join("cordis.patch.yml");
        ensure_marketplace_patch(&path).expect("ensure marketplace patch");
        let contents = fs::read_to_string(&path).expect("read generated patch");
        assert!(contents.contains(MARKETPLACE_PATCH_START));
        assert!(contents.contains(MARKETPLACE_PATCH_END));
        assert!(contents.contains("- id: hub\n  disabled: true"));
        assert!(contents.contains("- id: dsh-market\n  disabled: true"));
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn keeps_existing_managed_block() {
        let directory = temp_patch_dir("existing");
        fs::create_dir_all(&directory).expect("create test directory");
        let path = directory.join("cordis.patch.yml");
        let initial = format!(
            "{MARKETPLACE_PATCH_START}\n- id: hub\n  disabled: false\n{MARKETPLACE_PATCH_END}\n"
        );
        fs::write(&path, &initial).expect("write initial patch");
        ensure_marketplace_patch(&path).expect("ensure marketplace patch");
        let contents = fs::read_to_string(&path).expect("read patch");
        assert_eq!(contents, initial);
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn preserves_user_content_outside_managed_block() {
        let directory = temp_patch_dir("user-content");
        fs::create_dir_all(&directory).expect("create test directory");
        let path = directory.join("cordis.patch.yml");
        let user_content = "- insert:\n    - id: my-plugin\n      name: '@user/my-plugin'\n";
        fs::write(&path, user_content).expect("write user patch");
        ensure_marketplace_patch(&path).expect("ensure marketplace patch");
        let contents = fs::read_to_string(&path).expect("read patch");
        assert!(contents.starts_with(user_content.trim_end()));
        assert!(contents.contains(MARKETPLACE_PATCH_START));
        assert!(contents.contains(MARKETPLACE_PATCH_END));
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn set_marketplace_rewrites_each_option_and_preserves_user_content() {
        let directory = temp_patch_dir("set-marketplace");
        fs::create_dir_all(&directory).expect("create test directory");
        let path = directory.join("cordis.patch.yml");
        let user_content = "- insert:\n    - id: my-plugin\n      name: '@user/my-plugin'\n";
        fs::write(
            &path,
            format!(
                "{user_content}{MARKETPLACE_PATCH_START}\n- id: hub\n  disabled: true\n- id: dsh-market\n  disabled: true\n{MARKETPLACE_PATCH_END}\n"
            ),
        )
        .expect("write patch");

        set_marketplace_at(&path, Marketplace::DshMarket).expect("set dshmarket");
        let contents = fs::read_to_string(&path).expect("read patch");
        assert!(contents.starts_with(user_content.trim_end()));
        assert!(contents.contains("- id: hub\n  disabled: true"));
        assert!(contents.contains("- id: dsh-market\n  disabled: false"));

        set_marketplace_at(&path, Marketplace::DshFish).expect("set dsh-fish");
        let contents = fs::read_to_string(&path).expect("read patch");
        assert!(contents.starts_with(user_content.trim_end()));
        assert!(contents.contains("- id: hub\n  disabled: false"));
        assert!(contents.contains("- id: dsh-market\n  disabled: true"));

        set_marketplace_at(&path, Marketplace::None).expect("set none");
        let contents = fs::read_to_string(&path).expect("read patch");
        assert!(contents.starts_with(user_content.trim_end()));
        assert!(contents.contains("- id: hub\n  disabled: true"));
        assert!(contents.contains("- id: dsh-market\n  disabled: true"));

        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn set_marketplace_creates_block_when_missing() {
        let directory = temp_patch_dir("set-missing");
        fs::create_dir_all(&directory).expect("create test directory");
        let path = directory.join("cordis.patch.yml");
        set_marketplace_at(&path, Marketplace::None).expect("set marketplace");
        let contents = fs::read_to_string(&path).expect("read patch");
        assert!(contents.contains(MARKETPLACE_PATCH_START));
        assert!(contents.contains("- id: hub\n  disabled: true"));
        assert!(contents.contains("- id: dsh-market\n  disabled: true"));
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn incomplete_markers_are_rejected_not_appended() {
        let directory = temp_patch_dir("incomplete");
        fs::create_dir_all(&directory).expect("create test directory");
        let path = directory.join("cordis.patch.yml");
        fs::write(
            &path,
            format!("{MARKETPLACE_PATCH_START}\n- id: hub\n  disabled: true\n"),
        )
        .expect("write partial patch");

        let error =
            set_marketplace_at(&path, Marketplace::None).expect_err("incomplete markers must fail");
        assert!(error.to_string().contains("incomplete"));

        let contents = fs::read_to_string(&path).expect("read patch");
        assert_eq!(
            contents.matches(MARKETPLACE_PATCH_START).count(),
            1,
            "must not append a second managed block"
        );
        let _ = fs::remove_dir_all(directory);
    }
}
