import { createPluginRecoveryDialog } from './features/failsafe/recovery-dialog.js';
import { createStartupLogDialog } from './features/failsafe/startup-log-dialog.js';

const status = document.querySelector('#status');
const detail = document.querySelector('#detail');
const retry = document.querySelector('#retry');

const translations = {
  zh: {
    lang: 'zh-CN',
    states: {
      preparing: '正在准备本地运行环境…',
      installing: '首次启动准备中，请稍候',
      starting: '正在启动 DeepSeek Harness…',
      ready: '启动完成，正在打开 DSH…',
      recovering: '正在恢复插件…',
      failed: 'DSH 启动失败',
    },
    preparing: '正在准备…',
    retry: '重试启动',
    pluginRecovery: {
      prefix: '无法加载插件 ',
      suffix: '，该插件可能安装不完整。',
      question: '移除并尝试重新启动吗？',
      confirm: '确定',
      cancel: '取消',
    },
    startupLog: {
      prompt: '启动失败。请将以下信息附在 Issue 中：',
      empty: '本次启动没有产生可展示的日志。',
      report: '到 GitHub 提 Issue',
    },
    tauriUnavailable: 'Tauri API 不可用。请通过桌面客户端启动。',
  },
  en: {
    lang: 'en',
    states: {
      preparing: 'Preparing the local runtime…',
      installing: 'Preparing for first launch. Please wait.',
      starting: 'Starting DeepSeek Harness…',
      ready: 'DSH is ready. Opening…',
      recovering: 'Recovering the plugin…',
      failed: 'DSH failed to start',
    },
    preparing: 'Preparing…',
    retry: 'Retry',
    pluginRecovery: {
      prefix: 'Could not load plugin ',
      suffix: '. It may not have installed completely.',
      question: 'Remove it and try restarting?',
      confirm: 'Remove and restart',
      cancel: 'Cancel',
    },
    startupLog: {
      prompt: 'Startup failed. Please include this information in an issue:',
      empty: 'This launch did not produce any log output.',
      report: 'Report on GitHub',
    },
    tauriUnavailable: 'The Tauri API is unavailable. Launch this page from the desktop app.',
  },
};

function detectBrowserLocale() {
  const requested = [...(navigator.languages ?? []), navigator.language];
  for (const tag of requested) {
    const locale = tag?.toLowerCase().split('-')[0];
    if (locale === 'zh' || locale === 'en') return locale;
  }
  return 'en';
}

let locale = detectBrowserLocale();
let currentStatus = { state: 'preparing' };
let dismissedRecoveryKey = null;
let dismissedStartupLogKey = null;

const recoveryDialog = createPluginRecoveryDialog({
  dialog: document.querySelector('#plugin-recovery'),
  prefix: document.querySelector('#plugin-recovery-prefix'),
  packageName: document.querySelector('#plugin-recovery-package'),
  suffix: document.querySelector('#plugin-recovery-suffix'),
  question: document.querySelector('#plugin-recovery-question'),
  confirm: document.querySelector('#plugin-recovery-confirm'),
  cancel: document.querySelector('#plugin-recovery-cancel'),
  onConfirm: () => void recoverFailedPlugin(),
  onCancel: () => {
    dismissedRecoveryKey = recoveryKey(currentStatus.recovery);
  },
});

const startupLogDialog = createStartupLogDialog({
  dialog: document.querySelector('#startup-log'),
  log: document.querySelector('#startup-log-content'),
  prompt: document.querySelector('#startup-log-prompt'),
  report: document.querySelector('#startup-log-report'),
  onDismiss: () => {
    dismissedStartupLogKey = startupLogKey(currentStatus);
  },
  onReport: () => void openIssue(),
});

function recoveryKey(recovery) {
  return recovery ? `${recovery.entryId}\u0000${recovery.packageName}` : null;
}

function startupLogKey(statusValue) {
  return typeof statusValue?.startupLog === 'string'
    ? `${statusValue.message ?? ''}\u0000${statusValue.startupLog}`
    : null;
}

function render(value) {
  currentStatus = value;
  const copy = translations[locale];
  status.textContent = copy.states[value.state] ?? copy.preparing;
  detail.textContent = value.message ?? '';
  retry.hidden = value.state !== 'failed';
  const recovery = value.state === 'failed' ? value.recovery : null;
  if (!recovery) dismissedRecoveryKey = null;
  recoveryDialog.resetBusy();
  recoveryDialog.render({
    recovery,
    copy: copy.pluginRecovery,
    visible: recoveryKey(recovery) !== dismissedRecoveryKey,
  });
  const startupLog = value.state === 'failed' && !recovery ? value.startupLog : null;
  if (typeof startupLog !== 'string') dismissedStartupLogKey = null;
  startupLogDialog.render({
    startupLog,
    copy: copy.startupLog,
    visible: startupLogKey(value) !== dismissedStartupLogKey,
  });
}

function applyLocale(nextLocale) {
  if (!translations[nextLocale]) return;
  locale = nextLocale;
  const copy = translations[locale];
  document.documentElement.lang = copy.lang;
  retry.textContent = copy.retry;
  render(currentStatus);
}

applyLocale(locale);

const tauri = window.__TAURI__;
function reportClientError(message) {
  if (!tauri?.core?.invoke) return;
  void tauri.core.invoke('record_client_error', { message: String(message) }).catch(() => {});
}

async function recoverFailedPlugin() {
  try {
    render(await tauri.core.invoke('recover_failed_plugin'));
  } catch (error) {
    reportClientError(error);
    render({
      state: 'failed',
      message: String(error),
      recovery: currentStatus.recovery,
    });
  }
}

async function openIssue() {
  try {
    await tauri.core.invoke('open_external_url', {
      url: 'https://github.com/liangchen-harold/local-dsh/issues/new',
    });
  } catch (error) {
    reportClientError(error);
  }
}

window.addEventListener('error', (event) => reportClientError(event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => reportClientError(event.reason));

if (!tauri) {
  render({ state: 'failed', message: translations[locale].tauriUnavailable });
} else {
  tauri.core.invoke('startup_locale').then((savedLocale) => {
    if (savedLocale) applyLocale(savedLocale);
  }).catch(reportClientError);
  tauri.event.listen('dsh-status', ({ payload }) => render(payload));
  tauri.core.invoke('dsh_status').then(render).catch((error) => {
    reportClientError(error);
    render({ state: 'failed', message: String(error) });
  });
  retry.addEventListener('click', async () => {
    retry.hidden = true;
    try {
      render(await tauri.core.invoke('restart_dsh'));
    } catch (error) {
      render({ state: 'failed', message: String(error) });
    }
  });
}
