use std::{
    io::Read,
    net::TcpListener,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tiny_http::{Header, Request, Response, Server, StatusCode};

use crate::{
    error::{AppError, AppResult},
    features::local_models::{self, HardwareRecommendation, LlamaStatus, ModelStatus},
    platform::dsh::profile::{self, Marketplace},
    platform::runtime::{self, RuntimeEdition, RuntimeState},
};

const MAX_BODY_BYTES: u64 = 64 * 1024;

#[derive(Clone)]
pub struct ControlBridge {
    pub url: String,
    pub token: String,
    stop: Arc<AtomicBool>,
}

impl ControlBridge {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// Control Bridge 的地址、token 与停止信号，由 `lib.rs` 注册。
#[derive(Default)]
pub struct ControlBridgeState {
    pub control_bridge: Mutex<Option<ControlBridge>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ControlState {
    runtime: ControlRuntime,
    models: Vec<ModelStatus>,
    hardware: HardwareRecommendation,
    llama: LlamaStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    legacy_selected_model_id: Option<String>,
    versions: ControlVersions,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ControlRuntime {
    edition: RuntimeEdition,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ControlVersions {
    local_dsh: &'static str,
    dsh: String,
    llama_cpp: Option<String>,
    node: String,
    pnpm: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelRequest {
    model_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MarketplaceRequest {
    marketplace: Marketplace,
}

pub fn ensure_started(app: &AppHandle) -> AppResult<ControlBridge> {
    let state = app.state::<ControlBridgeState>();
    let mut slot = state
        .control_bridge
        .lock()
        .expect("control bridge state poisoned");
    if let Some(bridge) = slot.as_ref() {
        return Ok(bridge.clone());
    }

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| AppError::Message(format!("bind Local DSH control bridge: {error}")))?;
    let address = listener
        .local_addr()
        .map_err(|error| AppError::Message(format!("read control bridge address: {error}")))?;
    let server = Server::from_listener(listener, None)
        .map_err(|error| AppError::Message(format!("start Local DSH control bridge: {error}")))?;
    let token = crate::platform::rand::random_token("control bridge")?;
    let stop = Arc::new(AtomicBool::new(false));
    let bridge = ControlBridge {
        url: format!("http://{address}"),
        token: token.clone(),
        stop: stop.clone(),
    };
    let app = app.clone();
    thread::spawn(move || serve(app, server, token, stop));
    *slot = Some(bridge.clone());
    Ok(bridge)
}

fn serve(app: AppHandle, server: Server, token: String, stop: Arc<AtomicBool>) {
    while !stop.load(Ordering::Relaxed) {
        match server.recv_timeout(Duration::from_millis(250)) {
            Ok(Some(request)) => {
                let app = app.clone();
                let token = token.clone();
                thread::spawn(move || handle(&app, request, &token));
            }
            Ok(None) => {}
            Err(error) => {
                eprintln!("Local DSH control bridge stopped: {error}");
                break;
            }
        }
    }
}

fn handle(app: &AppHandle, mut request: Request, token: &str) {
    let authorized = request
        .headers()
        .iter()
        .find(|header| header.field.equiv("Authorization"))
        .is_some_and(|header| header.value.as_str() == format!("Bearer {token}"));
    if !authorized {
        respond_json(
            request,
            401,
            &serde_json::json!({ "error": "unauthorized" }),
        );
        return;
    }

    let method = request.method().as_str().to_owned();
    let path = request
        .url()
        .split('?')
        .next()
        .unwrap_or(request.url())
        .to_owned();
    let result = dispatch(app, &mut request, &method, &path);
    match result {
        Ok((status, value)) => respond_json(request, status, &value),
        Err(error) => {
            let (status, code) = match &error {
                AppError::LlamaOwnerConflict => (400, Some("llama_owner_conflict")),
                AppError::LocalInferenceUnavailable => (409, Some("local_inference_unavailable")),
                _ => (400, None),
            };
            respond_json(
                request,
                status,
                &serde_json::json!({ "error": error.to_string(), "code": code }),
            )
        }
    }
}

fn dispatch(
    app: &AppHandle,
    request: &mut Request,
    method: &str,
    path: &str,
) -> AppResult<(u16, serde_json::Value)> {
    match (method, path) {
        ("GET", "/v1/state") => {
            let runtime = app
                .state::<RuntimeState>()
                .runtime
                .lock()
                .expect("runtime state poisoned")
                .clone()
                .ok_or_else(|| AppError::Message("Local DSH runtime is unavailable".into()))?;
            let inference = runtime.manifest.local_inference.as_ref();
            let (models, hardware) = if inference.is_some() {
                let catalog = local_models::model_catalog(app)?;
                (catalog.models, catalog.hardware)
            } else {
                (Vec::new(), HardwareRecommendation::unavailable())
            };
            let state = ControlState {
                runtime: ControlRuntime {
                    edition: runtime.manifest.runtime_edition,
                },
                models,
                hardware,
                llama: local_models::llama_status(app),
                legacy_selected_model_id: local_models::legacy_selected_model_id(),
                versions: ControlVersions {
                    local_dsh: runtime::APP_BUILD_VERSION,
                    dsh: runtime.manifest.versions.dsh,
                    llama_cpp: inference.map(|value| value.version.clone()),
                    node: runtime.manifest.versions.node,
                    pnpm: runtime.manifest.versions.pnpm,
                },
            };
            Ok((200, serde_json::to_value(state)?))
        }
        ("POST", "/v1/models/download") => {
            let body: ModelRequest = read_json(request)?;
            local_models::start_model_download(app, body.model_id)?;
            Ok((202, serde_json::json!({ "ok": true })))
        }
        ("POST", "/v1/models/download/cancel") => {
            local_models::require_local_inference(app)?;
            let body: ModelRequest = read_json(request)?;
            local_models::cancel_model_download(app, &body.model_id);
            Ok((200, serde_json::json!({ "ok": true })))
        }
        ("POST", "/v1/llama/ensure") => {
            let body: ModelRequest = read_json(request)?;
            Ok((
                200,
                serde_json::to_value(local_models::ensure_llama(app, &body.model_id)?)?,
            ))
        }
        ("POST", "/v1/llama/stop") => {
            local_models::require_local_inference(app)?;
            local_models::shutdown_llama(app);
            Ok((200, serde_json::to_value(local_models::llama_status(app))?))
        }
        ("POST", "/v1/marketplace") => {
            let body: MarketplaceRequest = read_json(request)?;
            profile::set_marketplace(body.marketplace)?;
            Ok((200, serde_json::json!({ "ok": true })))
        }
        _ => Ok((404, serde_json::json!({ "error": "not found" }))),
    }
}

fn read_json<T: serde::de::DeserializeOwned>(request: &mut Request) -> AppResult<T> {
    let mut data = Vec::new();
    request
        .as_reader()
        .take(MAX_BODY_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(|error| AppError::Message(format!("read control request: {error}")))?;
    if data.len() as u64 > MAX_BODY_BYTES {
        return Err(AppError::Message(
            "control request body is too large".into(),
        ));
    }
    Ok(serde_json::from_slice(&data)?)
}

fn respond_json(request: Request, status: u16, value: &serde_json::Value) {
    let data = serde_json::to_vec(value)
        .unwrap_or_else(|_| b"{\"error\":\"serialization failed\"}".to_vec());
    let content_type = Header::from_bytes(
        b"content-type".as_slice(),
        b"application/json; charset=utf-8".as_slice(),
    )
    .expect("static content-type header is valid");
    let response = Response::from_data(data)
        .with_status_code(StatusCode(status))
        .with_header(content_type);
    let _ = request.respond(response);
}

#[cfg(test)]
mod tests {
    use super::*;

    const STOPPED_STATE_FIXTURE: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../tests/fixtures/control-bridge/state-stopped.json"
    ));
    const READY_STATE_FIXTURE: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../tests/fixtures/control-bridge/state-ready.json"
    ));
    const LITE_STATE_FIXTURE: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../tests/fixtures/control-bridge/state-lite.json"
    ));

    fn fixture_state(llama: LlamaStatus, legacy_selected_model_id: Option<String>) -> ControlState {
        ControlState {
            runtime: ControlRuntime {
                edition: RuntimeEdition::Full,
            },
            models: Vec::new(),
            hardware: HardwareRecommendation {
                platform: "macos".into(),
                backend: None,
                capacity_metric: None,
                capacity_gib: None,
                recommended_model_id: None,
            },
            llama,
            legacy_selected_model_id,
            versions: ControlVersions {
                local_dsh: "v0.0.0-test",
                dsh: "0.0.0-test".into(),
                llama_cpp: Some("test".into()),
                node: "0.0.0-test".into(),
                pnpm: "0.0.0-test".into(),
            },
        }
    }

    fn assert_contract_fixture(state: ControlState, fixture: &str) {
        let actual = serde_json::to_value(state).expect("serialize control state fixture");
        let expected = serde_json::from_str::<serde_json::Value>(fixture)
            .expect("parse shared control state fixture");

        assert_eq!(actual, expected);
    }

    #[test]
    fn stopped_state_matches_shared_control_bridge_contract() {
        assert_contract_fixture(
            fixture_state(LlamaStatus::stopped(), None),
            STOPPED_STATE_FIXTURE,
        );
    }

    #[test]
    fn lite_state_matches_shared_control_bridge_contract() {
        assert_contract_fixture(
            ControlState {
                runtime: ControlRuntime {
                    edition: RuntimeEdition::Lite,
                },
                models: Vec::new(),
                hardware: HardwareRecommendation::unavailable(),
                llama: LlamaStatus::stopped(),
                legacy_selected_model_id: None,
                versions: ControlVersions {
                    local_dsh: "v0.0.0-test",
                    dsh: "0.0.0-test".into(),
                    llama_cpp: None,
                    node: "0.0.0-test".into(),
                    pnpm: "0.0.0-test".into(),
                },
            },
            LITE_STATE_FIXTURE,
        );
    }

    #[test]
    fn ready_state_matches_shared_control_bridge_contract() {
        assert_contract_fixture(
            fixture_state(
                LlamaStatus {
                    state: "ready".into(),
                    model_id: Some("test-model".into()),
                    model_alias: Some("test-model-alias".into()),
                    model_label: Some("Test Model".into()),
                    endpoint: Some("http://127.0.0.1:12345".into()),
                    context_window: Some(65_536),
                    message: Some("ready for contract test".into()),
                },
                Some("legacy-model".into()),
            ),
            READY_STATE_FIXTURE,
        );
    }
}
