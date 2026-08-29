use crate::error::{AppError, AppResult};

/// 生成 32 字节随机 hex token（横切能力，供 Control Bridge 与 Local Models 凭据使用）。
pub fn random_token(purpose: &str) -> AppResult<String> {
    let mut secret = [0_u8; 32];
    getrandom::fill(&mut secret)
        .map_err(|error| AppError::Message(format!("generate {purpose} token: {error}")))?;
    Ok(secret.iter().map(|byte| format!("{byte:02x}")).collect())
}
