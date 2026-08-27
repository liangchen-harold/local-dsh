use std::{
    io::Read,
    net::TcpListener,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tiny_http::{Header, Request, Response, Server, StatusCode};

use crate::{
    dsh::HostState,
    error::{AppError, AppResult},
    models,
};

const MAX_BODY_BYTES: u64 = 64 * 1024;

#[derive(Clone)]
pub struct ControlBridge {
    pub url: String,
    pub token: String,
    pub llama_api_key: String,
    stop: Arc<AtomicBool>,
}

impl ControlBridge {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ControlState {
    models: Vec<models::ModelStatus>,
    hardware: models::HardwareRecommendation,
    llama: models::LlamaStatus,
    legacy_selected_model_id: Option<String>,
    versions: ControlVersions,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ControlVersions {
    local_dsh: &'static str,
    dsh: String,
    llama_cpp: String,
    node: String,
    pnpm: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelRequest {
    model_id: String,
}

pub fn ensure_started(app: &AppHandle) -> AppResult<ControlBridge> {
    let state = app.state::<HostState>();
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
    let token = random_token("control bridge")?;
    let llama_api_key = random_token("llama.cpp API")?;
    let stop = Arc::new(AtomicBool::new(false));
    let bridge = ControlBridge {
        url: format!("http://{address}"),
        token: token.clone(),
        llama_api_key,
        stop: stop.clone(),
    };
    let app = app.clone();
    thread::spawn(move || serve(app, server, token, stop));
    *slot = Some(bridge.clone());
    Ok(bridge)
}

fn random_token(purpose: &str) -> AppResult<String> {
    let mut secret = [0_u8; 32];
    getrandom::fill(&mut secret)
        .map_err(|error| AppError::Message(format!("generate {purpose} token: {error}")))?;
    Ok(secret.iter().map(|byte| format!("{byte:02x}")).collect())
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
            let code = match &error {
                AppError::LlamaOwnerConflict => Some("llama_owner_conflict"),
                _ => None,
            };
            respond_json(
                request,
                400,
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
            let host_state = app.state::<HostState>();
            let runtime = host_state
                .runtime
                .lock()
                .expect("runtime state poisoned")
                .clone()
                .ok_or_else(|| AppError::Message("Local DSH runtime is unavailable".into()))?;
            let catalog = models::model_catalog(app)?;
            let state = ControlState {
                models: catalog.models,
                hardware: catalog.hardware,
                llama: models::llama_status(app),
                legacy_selected_model_id: models::legacy_selected_model_id(),
                versions: ControlVersions {
                    local_dsh: crate::runtime::APP_BUILD_VERSION,
                    dsh: runtime.manifest.versions.dsh,
                    llama_cpp: runtime.manifest.versions.llama_cpp,
                    node: runtime.manifest.versions.node,
                    pnpm: runtime.manifest.versions.pnpm,
                },
            };
            Ok((200, serde_json::to_value(state)?))
        }
        ("POST", "/v1/models/download") => {
            let body: ModelRequest = read_json(request)?;
            models::start_model_download(app, body.model_id)?;
            Ok((202, serde_json::json!({ "ok": true })))
        }
        ("POST", "/v1/models/download/cancel") => {
            let body: ModelRequest = read_json(request)?;
            models::cancel_model_download(app, &body.model_id);
            Ok((200, serde_json::json!({ "ok": true })))
        }
        ("POST", "/v1/llama/ensure") => {
            let body: ModelRequest = read_json(request)?;
            Ok((
                200,
                serde_json::to_value(models::ensure_llama(app, &body.model_id)?)?,
            ))
        }
        ("POST", "/v1/llama/stop") => {
            models::shutdown_llama(app);
            Ok((200, serde_json::to_value(models::llama_status(app))?))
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
