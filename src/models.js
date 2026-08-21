const { core, event } = window.__TAURI__;
const list = document.querySelector('#models');
const refresh = document.querySelector('#refresh');
const serviceStatus = document.querySelector('#service-status');
const stopService = document.querySelector('#stop-service');
const progress = new Map();

function bytes(value) {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let number = value;
  let unit = 0;
  while (number >= 1024 && unit < units.length - 1) { number /= 1024; unit += 1; }
  return `${number.toFixed(unit > 1 ? 1 : 0)} ${units[unit]}`;
}

async function load() {
  const models = await core.invoke('model_catalog');
  list.replaceChildren(...models.map(card));
  renderService(await core.invoke('llama_status'));
}

function card(model) {
  const element = document.createElement('article');
  element.className = 'model-card';
  const current = progress.get(model.id);
  const action = model.installed ? '启动' : model.downloading ? '取消' : '下载';
  element.innerHTML = `
    <h2>${model.label}</h2>
    <p>${model.description}</p>
    <p class="meta">下载大小 ${bytes(model.totalSize)}</p>
    <div class="actions">
      <button data-action="${action}">${action}</button>
      <span class="progress">${current ?? (model.installed ? '已安装并校验' : '')}</span>
    </div>`;
  element.querySelector('button').addEventListener('click', async () => {
    try {
      if (model.installed) {
        renderService({ state: 'starting', modelId: model.id });
        renderService(await core.invoke('start_llama', { modelId: model.id }));
      } else if (model.downloading) {
        await core.invoke('cancel_model_download', { modelId: model.id });
      } else {
        await core.invoke('start_model_download', { modelId: model.id });
        await load();
      }
    } catch (error) {
      progress.set(model.id, String(error));
      await load();
    }
  });
  return element;
}

function renderService(status) {
  const text = {
    stopped: '未启动',
    starting: `正在加载 ${status.modelId ?? ''}…`,
    ready: `${status.modelId} 已启动：${status.endpoint}`,
    failed: status.message ?? '启动失败',
  };
  serviceStatus.textContent = text[status.state] ?? status.state;
  stopService.hidden = !['starting', 'ready'].includes(status.state);
}

event.listen('model-download-progress', async ({ payload }) => {
  if (payload.state === 'running') {
    progress.set(payload.modelId, `${payload.fileRole} ${Math.round(payload.receivedBytes / payload.totalBytes * 100)}%`);
  } else {
    progress.set(payload.modelId, payload.state === 'completed' ? '下载及校验完成' : payload.message ?? payload.state);
  }
  await load();
});
event.listen('llama-status', ({ payload }) => renderService(payload));
refresh.addEventListener('click', load);
stopService.addEventListener('click', async () => renderService(await core.invoke('stop_llama')));
load().catch((error) => { list.textContent = String(error); });
