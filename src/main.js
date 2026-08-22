const status = document.querySelector('#status');
const detail = document.querySelector('#detail');
const retry = document.querySelector('#retry');

function render(value) {
  const labels = {
    preparing: '正在准备本地运行环境…',
    installing: '正在解压内置运行环境…',
    starting: '正在启动 DeepSeek Harness…',
    ready: '启动完成，正在打开 DSH…',
    failed: 'DSH 启动失败',
  };
  status.textContent = labels[value.state] ?? '正在准备…';
  detail.textContent = value.message ?? '';
  retry.hidden = value.state !== 'failed';
}

const tauri = window.__TAURI__;
if (!tauri) {
  render({ state: 'failed', message: 'Tauri API 不可用。请通过桌面客户端启动。' });
} else {
  tauri.event.listen('dsh-status', ({ payload }) => render(payload));
  tauri.core.invoke('dsh_status').then(render).catch((error) => {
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
