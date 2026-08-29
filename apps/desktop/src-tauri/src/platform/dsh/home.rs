use std::path::PathBuf;

use crate::error::{AppError, AppResult};

/// DSH Home 是 DSH 定义的平台契约。Rust 无法直接调用 TypeScript 的
/// `@deepseek-ai/dsh-home-paths`，因此保留一份等价实现，解析语义与 DSH 一致：
/// 优先继承 `DSH_HOME`，未设置时使用 `~/.dsh`。
pub fn dsh_home() -> AppResult<PathBuf> {
    if let Some(value) = std::env::var_os("DSH_HOME").filter(|value| !value.is_empty()) {
        return Ok(PathBuf::from(value));
    }
    dirs::home_dir()
        .map(|home| home.join(".dsh"))
        .ok_or_else(|| AppError::Message("cannot resolve standard DSH home".into()))
}
