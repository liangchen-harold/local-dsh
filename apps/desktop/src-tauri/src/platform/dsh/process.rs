use std::{
    fs::{self, OpenOptions},
    io::ErrorKind,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};

use reqwest::blocking::Client;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{
    error::{AppError, AppResult},
    platform::runtime::{InstalledRuntime, safe_join},
};

use super::{
    home::dsh_home,
    state::DshState,
    types::{DshStartupError, DshStatus},
};

/// 拉起 DSH 子进程并等待就绪（runtime、profile 与 Control Bridge 已由 `app` 层准备）。
///
/// 只返回中性的 [`DshStartupError`]；失败语义识别（failsafe）与状态上报由 `app` 层完成。
/// `llama_api_key` 与 Bridge 地址由 `app` 层传入，本模块不依赖 Local Models 或 `app`。
pub fn launch_dsh(
    app: &AppHandle,
    runtime: &InstalledRuntime,
    llama_api_key: &str,
    bridge_url: &str,
    bridge_token: &str,
) -> Result<(), DshStartupError> {
    let app_data = app
        .path()
        .app_local_data_dir()
        .map_err(|error| AppError::Message(format!("resolve app local data directory: {error}")))?;
    let state = app.state::<DshState>();
    state.set_status(app, DshStatus::new("starting", None));

    let port = reserve_port()?;
    let node = safe_join(&runtime.root, &runtime.manifest.entries.node)?;
    let dsh = safe_join(&runtime.root, &runtime.manifest.entries.dsh)?;
    let workspace = app_data.join("launch-workspace");
    let logs = app_data.join("logs");
    fs::create_dir_all(&workspace)
        .map_err(|error| AppError::io("create launch workspace", &workspace, error))?;
    fs::create_dir_all(&logs)
        .map_err(|error| AppError::io("create log directory", &logs, error))?;
    let log_path = logs.join("dsh.log");
    let log_offset = match fs::metadata(&log_path) {
        Ok(metadata) => metadata.len(),
        Err(error) if error.kind() == ErrorKind::NotFound => 0,
        Err(error) => return Err(AppError::io("inspect DSH log", &log_path, error).into()),
    };
    let stdout = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|error| AppError::io("open DSH log", &log_path, error))?;
    let stderr = stdout
        .try_clone()
        .map_err(|error| AppError::io("clone DSH log", &log_path, error))?;

    let mut command = Command::new(&node);
    let runtime_path = prepend_path(runtime.root.join("bin"))?;
    command.arg(&dsh).arg("--profile").arg("local-dsh");
    #[cfg(debug_assertions)]
    if let Some(patch) = std::env::var_os("LOCAL_DSH_DEV_PATCH_PATH") {
        command.arg("--patch").arg(patch);
    }
    command
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(port.to_string())
        .arg("--trusted-host")
        .arg("127.0.0.1")
        .arg("--no-open")
        .current_dir(&workspace)
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));
    command.env("PATH", runtime_path);
    command.env("LOCAL_DSH_CONTROL_URL", bridge_url);
    command.env("LOCAL_DSH_CONTROL_TOKEN", bridge_token);
    command.env("LOCAL_DSH_LLAMA_API_KEY", llama_api_key);
    hide_console(&mut command);
    let child = command
        .spawn()
        .map_err(|error| AppError::io("start DSH", &node, error))?;

    *state.dsh_child.lock().expect("DSH child state poisoned") = Some(child);
    // 从这里开始，任何启动错误都必须回收刚拉起的子进程。只有 DSH 已就绪且
    // WebView 成功切换到服务页面后，才能把进程所有权交给 DshState。
    let mut launch_guard = DshLaunchGuard::new(app);

    let url = format!("http://127.0.0.1:{port}");
    let ready_wait = wait_until_ready(app, &url, &log_path)?;
    match ready_wait {
        ReadyWait::Ready => {}
        outcome @ (ReadyWait::Exited | ReadyWait::TimedOut) => {
            let startup_log = truncate_startup_log(read_log_since(&log_path, log_offset)?);
            let exited = matches!(outcome, ReadyWait::Exited);
            let message = if exited {
                format!(
                    "DSH exited before becoming ready; see {}",
                    log_path.display()
                )
            } else {
                format!(
                    "DSH did not become ready within 60 seconds; see {}",
                    log_path.display()
                )
            };
            return Err(DshStartupError::Failed {
                message,
                startup_log,
                exited,
            });
        }
    }
    let ready = DshStatus {
        state: "ready".into(),
        message: None,
        url: Some(url.clone()),
        recovery: None,
        startup_log: None,
    };
    state.set_status(app, ready);
    navigate(app.get_webview_window("main"), &url)?;
    launch_guard.disarm();
    Ok(())
}

struct DshLaunchGuard<'a> {
    app: &'a AppHandle,
    armed: bool,
}

impl<'a> DshLaunchGuard<'a> {
    fn new(app: &'a AppHandle) -> Self {
        Self { app, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for DshLaunchGuard<'_> {
    fn drop(&mut self) {
        if self.armed {
            stop_dsh(self.app);
        }
    }
}

enum ReadyWait {
    Ready,
    Exited,
    TimedOut,
}

fn wait_until_ready(app: &AppHandle, url: &str, log_path: &Path) -> AppResult<ReadyWait> {
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(1))
        .build()?;
    for _ in 0..120 {
        let exited = {
            let state = app.state::<DshState>();
            let mut child = state.dsh_child.lock().expect("DSH child state poisoned");
            match child.as_mut() {
                Some(child) => child
                    .try_wait()
                    .map_err(|error| AppError::io("check DSH process", log_path, error))?
                    .is_some(),
                None => true,
            }
        };
        if exited {
            return Ok(ReadyWait::Exited);
        }
        if client
            .get(url)
            .send()
            .is_ok_and(|response| response.status().is_success())
        {
            return Ok(ReadyWait::Ready);
        }
        thread::sleep(Duration::from_millis(500));
    }
    Ok(ReadyWait::TimedOut)
}

fn read_log_since(path: &Path, offset: u64) -> AppResult<String> {
    let contents = fs::read(path).map_err(|error| AppError::io("read DSH log", path, error))?;
    let offset = usize::try_from(offset)
        .unwrap_or(contents.len())
        .min(contents.len());
    Ok(String::from_utf8_lossy(&contents[offset..]).into_owned())
}

fn truncate_startup_log(log: String) -> String {
    const MAX_LOG_LENGTH: usize = 64 * 1024;
    if log.len() <= MAX_LOG_LENGTH {
        return log;
    }
    let mut start = log.len() - MAX_LOG_LENGTH;
    while !log.is_char_boundary(start) {
        start += 1;
    }
    format!("… earlier startup output omitted\n{}", &log[start..])
}

/// 在启动失败报告中附带 profile 上下文（中性能力，供 `app` 层使用）。
pub(crate) fn startup_report_with_profile_context(mut report: String) -> String {
    const MAX_PROFILE_FILE_LENGTH: usize = 32 * 1024;
    let profile = match dsh_home() {
        Ok(home) => home.join("profiles").join("local-dsh"),
        Err(error) => {
            report.push_str(&format!(
                "\n\n--- Local DSH profile files ---\n<cannot resolve DSH_HOME: {error}>"
            ));
            return report;
        }
    };

    for file_name in ["cordis.yml", "cordis.patch.yml", "package.json"] {
        let path = profile.join(file_name);
        report.push_str(&format!("\n\n--- {} ---\n", path.display()));
        match fs::read(&path) {
            Ok(contents) => report.push_str(&truncate_profile_file(
                String::from_utf8_lossy(&contents).into_owned(),
                MAX_PROFILE_FILE_LENGTH,
            )),
            Err(error) if error.kind() == ErrorKind::NotFound => report.push_str("<not found>"),
            Err(error) => report.push_str(&format!("<cannot read file: {error}>")),
        }
    }
    report
}

fn truncate_profile_file(contents: String, max_length: usize) -> String {
    if contents.len() <= max_length {
        return contents;
    }
    let mut end = max_length;
    while !contents.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… file output omitted", &contents[..end])
}

fn reserve_port() -> AppResult<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| AppError::Message(format!("reserve DSH port: {error}")))?;
    let port = listener
        .local_addr()
        .map_err(|error| AppError::Message(format!("read reserved DSH port: {error}")))?
        .port();
    drop(listener);
    Ok(port)
}

pub(crate) fn prepend_path(directory: PathBuf) -> AppResult<std::ffi::OsString> {
    let mut paths = vec![directory];
    if let Some(current) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&current));
    }
    std::env::join_paths(paths)
        .map_err(|error| AppError::Message(format!("construct runtime PATH: {error}")))
}

fn navigate(window: Option<WebviewWindow>, url: &str) -> AppResult<()> {
    let window = window.ok_or_else(|| AppError::Message("main window does not exist".into()))?;
    let parsed = url::Url::parse(url)
        .map_err(|error| AppError::Message(format!("parse DSH URL: {error}")))?;
    window
        .navigate(parsed)
        .map_err(|error| AppError::Message(format!("open DSH: {error}")))
}

pub(crate) fn stop_dsh(app: &AppHandle) {
    let state = app.state::<DshState>();
    if let Some(mut child) = state
        .dsh_child
        .lock()
        .expect("DSH child state poisoned")
        .take()
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(windows)]
pub(crate) fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
pub(crate) fn hide_console(_command: &mut Command) {}
