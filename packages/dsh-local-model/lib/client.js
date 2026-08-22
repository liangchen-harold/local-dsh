window.__ModuleLoader__.load({
  id: "@local-dsh/dsh-local-model",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    "use strict";
    var __defProp = Object.defineProperty;
    var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __hasOwnProp = Object.prototype.hasOwnProperty;
    var __export = (target, all) => {
      for (var name in all)
        __defProp(target, name, { get: all[name], enumerable: true });
    };
    var __copyProps = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames(from))
          if (!__hasOwnProp.call(to, key) && key !== except)
            __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

    // src/client/index.tsx
    var index_exports = {};
    __export(index_exports, {
      apply: () => apply,
      inject: () => inject
    });
    module.exports = __toCommonJS(index_exports);

    // src/client/LocalModelsSection.tsx
    var import_react = require("react");
    var import_jsx_runtime = require("react/jsx-runtime");
    var API = "/api/local-models";
    function bytes(value) {
      const units = ["B", "KiB", "MiB", "GiB"];
      let amount = value;
      let unit = 0;
      while (amount >= 1024 && unit < units.length - 1) {
        amount /= 1024;
        unit += 1;
      }
      return `${amount.toFixed(unit > 1 ? 1 : 0)} ${units[unit]}`;
    }
    async function request(path, body) {
      const response = await fetch(`${API}${path}`, {
        method: body === void 0 ? "GET" : "POST",
        headers: body === void 0 ? void 0 : { "content-type": "application/json" },
        body: body === void 0 ? void 0 : JSON.stringify(body)
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
      return value;
    }
    function serviceText(status) {
      if (status.state === "ready") {
        const context = status.contextWindow === void 0 ? "" : ` \xB7 ${(status.contextWindow / 1024).toLocaleString(void 0, { maximumFractionDigits: 0 })}K \u4E0A\u4E0B\u6587`;
        return `${status.modelLabel ?? status.modelId ?? "\u6A21\u578B"} \u5DF2\u542F\u52A8${context}\uFF1A${status.endpoint ?? ""}`;
      }
      if (status.state === "starting") return `\u6B63\u5728\u52A0\u8F7D ${status.modelLabel ?? status.modelId ?? "\u6A21\u578B"}\u2026`;
      if (status.state === "failed") return status.message ?? "llama-server \u542F\u52A8\u5931\u8D25";
      return "\u672A\u542F\u52A8\uFF1B\u542F\u52A8\u6A21\u578B\u540E\u4F1A\u81EA\u52A8\u8BBE\u4E3A DSH \u65B0\u4F1A\u8BDD\u7684\u9ED8\u8BA4\u6A21\u578B\u3002";
    }
    function progressOf(model) {
      const progress = model.progress;
      if (progress === void 0 || progress.totalBytes <= 0) return 0;
      return Math.max(0, Math.min(100, progress.receivedBytes / progress.totalBytes * 100));
    }
    function progressText(model) {
      if (model.installed) return "\u5DF2\u5B89\u88C5\u5E76\u6821\u9A8C";
      const progress = model.progress;
      if (progress === void 0) return "";
      if (progress.state === "running") return `${progress.fileRole ?? "\u6587\u4EF6"} ${Math.round(progressOf(model))}%`;
      if (progress.state === "completed") return "\u4E0B\u8F7D\u53CA\u6821\u9A8C\u5B8C\u6210";
      if (progress.state === "cancelled") return "\u4E0B\u8F7D\u5DF2\u53D6\u6D88\uFF0C\u53EF\u7EE7\u7EED\u4E0B\u8F7D";
      return progress.message ?? progress.state;
    }
    function LocalModelsSection() {
      const [state, setState] = (0, import_react.useState)(null);
      const [pending, setPending] = (0, import_react.useState)(null);
      const [error, setError] = (0, import_react.useState)(null);
      const load = (0, import_react.useCallback)(async () => {
        try {
          setState(await request("/state"));
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      }, []);
      (0, import_react.useEffect)(() => {
        void load();
        const timer = window.setInterval(() => {
          void load();
        }, 1500);
        return () => window.clearInterval(timer);
      }, [load]);
      const act = (0, import_react.useCallback)(async (key, path, modelId) => {
        setPending(key);
        setError(null);
        try {
          await request(path, modelId === void 0 ? {} : { modelId });
          await load();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
          setPending(null);
        }
      }, [load]);
      const runningId = state?.llama.modelId;
      const busy = (0, import_react.useMemo)(() => pending !== null || state?.llama.state === "starting", [pending, state?.llama.state]);
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "localDshModels", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", { className: "localDshModels__header", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: "\u672C\u5730\u6A21\u578B" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "localDshModels__muted", children: "\u6A21\u578B\u4FDD\u5B58\u5728\u6807\u51C6 DSH Home \u7684 models/ \u4E2D\uFF0C\u7531\u5185\u7F6E llama.cpp \u8FD0\u884C\u3002" })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "localDshModels__secondary", disabled: pending !== null, onClick: () => {
            void load();
          }, children: "\u5237\u65B0" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "localDshModels__service", "aria-live": "polite", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "localDshModels__serviceHead", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { children: "llama.cpp \u670D\u52A1" }),
            (state?.llama.state === "ready" || state?.llama.state === "starting") && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "localDshModels__secondary", disabled: pending !== null, onClick: () => {
              void act("stop", "/llama/stop");
            }, children: "\u505C\u6B62" })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "localDshModels__meta", children: state === null ? "\u6B63\u5728\u8BFB\u53D6\u72B6\u6001\u2026" : serviceText(state.llama) })
        ] }),
        error !== null && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "localDshModels__error", role: "alert", children: error }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "localDshModels__list", children: (state?.models ?? []).map((model) => {
          const percentage = progressOf(model);
          const isRunning = runningId === model.id && state?.llama.state === "ready";
          return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { className: "localDshModels__card", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "localDshModels__cardHead", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { children: model.label }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "localDshModels__badge", children: isRunning ? "\u8FD0\u884C\u4E2D" : model.installed ? "\u5DF2\u5B89\u88C5" : bytes(model.totalSize) })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "localDshModels__muted", children: model.description }),
            model.downloading && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "localDshModels__progress", "aria-label": `\u4E0B\u8F7D\u8FDB\u5EA6 ${Math.round(percentage)}%`, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { width: `${percentage}%` } }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "localDshModels__actions", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "localDshModels__meta", "aria-live": "polite", children: progressText(model) }),
              model.installed ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: busy || isRunning, onClick: () => {
                void act(`start:${model.id}`, "/llama/start", model.id);
              }, children: isRunning ? "\u8FD0\u884C\u4E2D" : "\u542F\u52A8\u5E76\u4F7F\u7528" }) : model.downloading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "localDshModels__secondary", disabled: pending !== null, onClick: () => {
                void act(`cancel:${model.id}`, "/download/cancel", model.id);
              }, children: "\u53D6\u6D88" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: pending !== null, onClick: () => {
                void act(`download:${model.id}`, "/download", model.id);
              }, children: "\u4E0B\u8F7D" })
            ] })
          ] }, model.id);
        }) })
      ] });
    }

    // src/client/styles.ts
    var styles = String.raw`
    .localDshModels {
      max-width: 760px;
      color: var(--dsw-alias-label-primary);
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .localDshModels__header,
    .localDshModels__serviceHead,
    .localDshModels__cardHead,
    .localDshModels__actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .localDshModels__header,
    .localDshModels__serviceHead,
    .localDshModels__cardHead {
      justify-content: space-between;
    }
    .localDshModels h2,
    .localDshModels h3,
    .localDshModels p {
      margin: 0;
    }
    .localDshModels h2 {
      font-size: 18px;
      line-height: 28px;
      font-weight: 600;
    }
    .localDshModels h3 {
      font-size: 14px;
      line-height: 22px;
      font-weight: 500;
    }
    .localDshModels__muted,
    .localDshModels__meta {
      color: var(--dsw-alias-label-tertiary);
      font-size: 12px;
      line-height: 18px;
    }
    .localDshModels__error {
      color: var(--dsw-alias-state-error-primary);
      font-size: 12px;
      line-height: 18px;
    }
    .localDshModels__service,
    .localDshModels__card {
      border: 1px solid var(--dsw-alias-border-l2);
      border-radius: 12px;
      padding: 14px 16px;
    }
    .localDshModels__service {
      background: var(--dsw-alias-bg-module-platform);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .localDshModels__list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .localDshModels__card {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .localDshModels__badge {
      border: 1px solid var(--dsw-alias-border-l3);
      border-radius: 5px;
      padding: 1px 6px;
      color: var(--dsw-alias-label-secondary);
      font-size: 11px;
      line-height: 16px;
    }
    .localDshModels__actions {
      justify-content: flex-end;
      min-height: 32px;
    }
    .localDshModels button {
      box-sizing: border-box;
      min-width: 76px;
      height: 32px;
      border: none;
      border-radius: 16px;
      padding: 0 14px;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      background: var(--dsw-alias-button-primary-fill);
      color: var(--dsw-alias-label-primary-foreground);
    }
    .localDshModels button.localDshModels__secondary {
      border: 1px solid var(--dsw-alias-border-l2);
      background: transparent;
      color: var(--dsw-alias-label-primary);
    }
    .localDshModels button:hover:not(:disabled) {
      filter: brightness(.96);
    }
    .localDshModels button:disabled {
      opacity: .45;
      cursor: default;
    }
    .localDshModels button:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary);
      outline-offset: 2px;
    }
    .localDshModels__progress {
      flex: 1;
      height: 5px;
      overflow: hidden;
      border-radius: 3px;
      background: var(--dsw-alias-border-l2);
    }
    .localDshModels__progress > span {
      display: block;
      height: 100%;
      background: var(--dsw-alias-brand-primary);
      transition: width .2s ease;
    }
    `;

    // src/client/index.tsx
    var inject = ["slots"];
    function apply(ctx) {
      ctx.effect(() => {
        const style = document.createElement("style");
        style.dataset.plugin = "@local-dsh/dsh-local-model";
        style.dataset.pluginCss = "@local-dsh/dsh-local-model/local-models";
        style.textContent = styles;
        document.head.append(style);
        return () => style.remove();
      }, "local-dsh-models: styles");
      ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "local-models",
        order: 20,
        label: () => "\u672C\u5730\u6A21\u578B"
      }, LocalModelsSection));
    }

    return module.exports;
  },
});
