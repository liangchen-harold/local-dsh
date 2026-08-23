SHELL := /bin/bash
.DEFAULT_GOAL := help

-include Makefile.local

BUILD_DIR := $(CURDIR)/.build
TARGET_PLATFORM ?= $(shell bash scripts/detect-target.sh)
TOOLS_DIR := $(BUILD_DIR)/tools/$(TARGET_PLATFORM)
NODE := $(TOOLS_DIR)/node/bin/node
ifeq ($(findstring win32-,$(TARGET_PLATFORM)),win32-)
NODE := $(TOOLS_DIR)/node/node.exe
endif
RUN := $(NODE) scripts/run.mjs --target $(TARGET_PLATFORM)
TAURI_BUILD_ARGS := --no-bundle
ifneq ($(findstring darwin-,$(TARGET_PLATFORM)),)
TAURI_BUILD_ARGS := --bundles app,dmg
else ifneq ($(findstring linux-,$(TARGET_PLATFORM)),)
TAURI_BUILD_ARGS := --bundles appimage
endif
TOOLS_STAMP := $(TOOLS_DIR)/.installed.json
DEP_STAMP := $(BUILD_DIR)/stamps/$(TARGET_PLATFORM)/dep.json
LLAMA_STAMP := $(BUILD_DIR)/llama/$(TARGET_PLATFORM)/.source.json
PAYLOAD_MANIFEST := $(BUILD_DIR)/runtime/$(TARGET_PLATFORM)/payload/manifest.json
RUNTIME_CHECK_STAMP := $(BUILD_DIR)/runtime/$(TARGET_PLATFORM)/payload/.checked.json
RUNTIME_ARCHIVE := $(BUILD_DIR)/runtime/$(TARGET_PLATFORM)/local-dsh-runtime-$(TARGET_PLATFORM).tar.gz
RUNTIME_OUTER_MANIFEST := $(RUNTIME_ARCHIVE).manifest.json
PLUGIN_STAMP := $(BUILD_DIR)/stamps/$(TARGET_PLATFORM)/plugin.json

.PHONY: help tools lock dep plugin llama-stage runtime-stage runtime-check runtime-pack runtime dev build check clean clean-runtime clean-tools

help:
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

tools: ## 下载并校验仓库私有 Node，再安装固定版本 pnpm

tools: $(TOOLS_STAMP)

$(TOOLS_STAMP): runtime/package.json runtime/node-checksums.json scripts/bootstrap-tools.sh scripts/detect-target.sh
	@bash scripts/bootstrap-tools.sh "$(TARGET_PLATFORM)" "$(BUILD_DIR)"

lock: tools ## 更新根目录和 runtime 的 pnpm lockfile
	@$(RUN) lock

dep: $(DEP_STAMP) ## 使用仓库私有 Node/pnpm 安装桌面构建依赖

$(DEP_STAMP): $(TOOLS_STAMP) package.json pnpm-workspace.yaml packages/dsh-local-model/package.json pnpm-lock.yaml scripts/run.mjs
	@$(RUN) dep

plugin: $(PLUGIN_STAMP) ## 构建 DSH Host + React Client 插件

$(PLUGIN_STAMP): $(DEP_STAMP) LICENSE NOTICE packages/dsh-local-model/package.json packages/dsh-local-model/cordis.patch.yml packages/dsh-local-model/tsconfig.json $(shell find packages/dsh-local-model/src packages/dsh-local-model/scripts -type f)
	@$(RUN) plugin-build

llama-stage: $(LLAMA_STAMP) ## 下载、校验并 staging 当前平台 llama.cpp

$(LLAMA_STAMP): $(TOOLS_STAMP) runtime/llama-checksums.json scripts/run.mjs
	@$(RUN) llama-stage

runtime-stage: $(PAYLOAD_MANIFEST) ## 安装 DSH 并组装可搬运 runtime payload

$(PAYLOAD_MANIFEST): $(DEP_STAMP) $(PLUGIN_STAMP) $(LLAMA_STAMP) runtime/package.json runtime/pnpm-lock.yaml runtime/pnpm-workspace.yaml runtime/node-checksums.json LICENSE NOTICE THIRD_PARTY_NOTICES.md scripts/run.mjs
	@$(RUN) runtime-stage

runtime-check: $(RUNTIME_CHECK_STAMP) ## 对 payload 做入口、版本、链接和动态库检查

$(RUNTIME_CHECK_STAMP): $(PAYLOAD_MANIFEST) scripts/run.mjs
	@$(RUN) runtime-check

runtime-pack: $(RUNTIME_ARCHIVE) $(RUNTIME_OUTER_MANIFEST) ## 将 payload 归档并生成外层 manifest

$(RUNTIME_ARCHIVE) $(RUNTIME_OUTER_MANIFEST): $(RUNTIME_CHECK_STAMP) scripts/run.mjs
	@$(RUN) runtime-pack

runtime: runtime-pack ## 生成当前平台可嵌入 Tauri 的完整 runtime

check: runtime dep ## 执行前端、Rust 和 runtime smoke checks
	@$(RUN) check

dev: runtime dep ## 启动 Tauri，并热更新本地模型插件的 Host/Client bundle
	@$(RUN) dev

build: runtime dep ## 构建当前平台的标准分发产物
	@$(RUN) tauri build $(TAURI_BUILD_ARGS)

clean-runtime: ## 仅删除当前平台生成的 runtime
	@bash scripts/clean.sh "$(CURDIR)" "$(TARGET_PLATFORM)" runtime

clean-tools: ## 仅删除当前平台仓库私有工具链
	@bash scripts/clean.sh "$(CURDIR)" "$(TARGET_PLATFORM)" tools

clean: ## 删除本项目 .build、dist 和 Rust target
	@bash scripts/clean.sh "$(CURDIR)" "$(TARGET_PLATFORM)" all
