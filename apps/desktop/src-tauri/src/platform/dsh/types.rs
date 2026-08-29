use serde::Serialize;

use crate::error::AppError;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshStatus {
    pub state: String,
    pub message: Option<String>,
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovery: Option<DshRecovery>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub startup_log: Option<String>,
}

impl DshStatus {
    pub fn new(state: &str, message: impl Into<Option<String>>) -> Self {
        Self {
            state: state.into(),
            message: message.into(),
            url: None,
            recovery: None,
            startup_log: None,
        }
    }

    pub fn with_recovery(
        state: &str,
        message: impl Into<Option<String>>,
        recovery: DshRecovery,
    ) -> Self {
        Self {
            state: state.into(),
            message: message.into(),
            url: None,
            recovery: Some(recovery),
            startup_log: None,
        }
    }

    pub fn with_startup_log(
        state: &str,
        message: impl Into<Option<String>>,
        startup_log: String,
    ) -> Self {
        Self {
            state: state.into(),
            message: message.into(),
            url: None,
            recovery: None,
            startup_log: Some(startup_log),
        }
    }
}

/// 可恢复失败的展示信息（中性数据，不携带 failsafe 领域语义）。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshRecovery {
    pub entry_id: String,
    pub package_name: String,
    pub reason: String,
}

/// 中性的 DSH 启动失败信息，由 `app` 层交给 `features/failsafe` 识别。
#[derive(Debug)]
pub enum DshStartupError {
    Other(AppError),
    Failed {
        message: String,
        startup_log: String,
        exited: bool,
    },
}

impl From<AppError> for DshStartupError {
    fn from(error: AppError) -> Self {
        Self::Other(error)
    }
}

impl std::fmt::Display for DshStartupError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Other(error) => error.fmt(formatter),
            Self::Failed { message, .. } => formatter.write_str(message),
        }
    }
}
