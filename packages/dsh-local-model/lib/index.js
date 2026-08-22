// src/index.ts
import { settingsNamespace } from "@deepseek-ai/dsh-settings";
var API_ROOT = "/api/local-models";
var PROVIDER_ID = "local-llama";
var LOCAL_API_KEY_ENV = "LOCAL_DSH_LLAMA_API_KEY";
var LLM_SETTINGS = settingsNamespace("llm-pi-ai");
var MAX_BODY_BYTES = 64 * 1024;
var name = "local-dsh-models";
var inject = ["webServer", "settings", "agentDefaultModel"];
function json(res, status, value) {
  const body = JSON.stringify(value);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("content-length", Buffer.byteLength(body));
  res.setHeader("cache-control", "no-store");
  res.end(body);
}
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error("request body is too large");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("request body must be a JSON object");
  }
  return value;
}
function modelIdFrom(body) {
  const value = body.modelId;
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value)) {
    throw new Error("modelId is invalid");
  }
  return value;
}
function bridgeConfig() {
  const url = process.env.LOCAL_DSH_CONTROL_URL;
  const token = process.env.LOCAL_DSH_CONTROL_TOKEN;
  if (url === void 0 || token === void 0) {
    throw new Error("Local DSH control bridge is unavailable");
  }
  return { url: url.replace(/\/$/, ""), token };
}
async function callBridge(path, method, body) {
  const bridge = bridgeConfig();
  const response = await fetch(`${bridge.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${bridge.token}`,
      ...body === void 0 ? {} : { "content-type": "application/json" }
    },
    body: body === void 0 ? void 0 : JSON.stringify(body),
    signal: AbortSignal.timeout(75e3)
  });
  return { status: response.status, body: await response.text() };
}
function forward(res, reply) {
  res.statusCode = reply.status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(reply.body);
}
function readyStatus(reply) {
  if (reply.status < 200 || reply.status >= 300) {
    throw new Error(`llama-server start failed with HTTP ${reply.status}`);
  }
  const status = JSON.parse(reply.body);
  if (status.state !== "ready" || status.endpoint === void 0 || status.modelAlias === void 0 || status.modelLabel === void 0 || !Number.isSafeInteger(status.contextWindow) || status.contextWindow <= 0) {
    throw new Error(status.message ?? "llama-server did not become ready");
  }
  const endpoint = new URL(status.endpoint);
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1") {
    throw new Error("llama-server returned a non-loopback endpoint");
  }
  return status;
}
async function activateModel(ctx, status) {
  const endpoint = status.endpoint;
  const model = status.modelAlias;
  const contextWindow = status.contextWindow;
  const apiKey = process.env[LOCAL_API_KEY_ENV];
  if (apiKey === void 0 || apiKey.length === 0) {
    throw new Error("Local llama.cpp credential is unavailable");
  }
  const probe = await fetch(`${endpoint}/v1/models`, {
    headers: { authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(5e3)
  });
  if (!probe.ok) {
    throw new Error(`Local llama.cpp credential probe failed with HTTP ${probe.status}`);
  }
  await ctx.settings.mutate(LLM_SETTINGS, [{
    op: "set",
    path: ["providers", PROVIDER_ID],
    value: {
      displayName: "Local llama.cpp",
      apiKeyEnv: LOCAL_API_KEY_ENV,
      api: "openai-completions",
      baseURL: `${endpoint}/v1`,
      defaultInput: ["text", "image"],
      models: [{
        id: model,
        name: status.modelLabel,
        contextWindow,
        maxTokens: 8192,
        input: ["text", "image"]
      }]
    }
  }]);
  await ctx.agentDefaultModel.saveSelection({ provider: PROVIDER_ID, model });
}
async function handle(ctx, req, res) {
  const url = new URL(req.url ?? "/", "http://local-dsh.invalid");
  if (req.method === "GET" && url.pathname === `${API_ROOT}/state`) {
    forward(res, await callBridge("/v1/state", "GET"));
    return;
  }
  if (req.method !== "POST") {
    json(res, 405, { error: "method not allowed" });
    return;
  }
  if (url.pathname === `${API_ROOT}/llama/stop`) {
    forward(res, await callBridge("/v1/llama/stop", "POST"));
    return;
  }
  const body = await readJson(req);
  const modelId = modelIdFrom(body);
  if (url.pathname === `${API_ROOT}/download`) {
    forward(res, await callBridge("/v1/models/download", "POST", { modelId }));
    return;
  }
  if (url.pathname === `${API_ROOT}/download/cancel`) {
    forward(res, await callBridge("/v1/models/download/cancel", "POST", { modelId }));
    return;
  }
  if (url.pathname === `${API_ROOT}/llama/start`) {
    const reply = await callBridge("/v1/llama/start", "POST", { modelId });
    const status = readyStatus(reply);
    await activateModel(ctx, status);
    forward(res, reply);
    return;
  }
  json(res, 404, { error: "not found" });
}
function apply(ctx) {
  bridgeConfig();
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: API_ROOT,
    handler: async (req, res) => {
      try {
        await handle(ctx, req, res);
      } catch (error) {
        ctx.logger.error(error);
        if (!res.headersSent) {
          json(res, 500, { error: error instanceof Error ? error.message : String(error) });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    }
  }), "local-dsh-models: same-origin control API");
}
export {
  apply,
  inject,
  name
};
