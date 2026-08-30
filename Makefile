SHELL := /bin/bash
.DEFAULT_GOAL := help

-include Makefile.local

BUILD_DIR := $(CURDIR)/.build
DESKTOP_DIR := apps/desktop
RUNTIME_SOURCE_DIR := $(DESKTOP_DIR)/packaging/runtime
TARGET_PLATFORM ?= $(shell bash scripts/detect-target.sh)
RUNTIME_EDITION ?= $(if $(filter darwin-%,$(TARGET_PLATFORM)),full,lite)
TOOLS_DIR := $(BUILD_DIR)/tools/$(TARGET_PLATFORM)
NODE := $(TOOLS_DIR)/node/bin/node
ifeq ($(findstring win32-,$(TARGET_PLATFORM)),win32-)
NODE := $(TOOLS_DIR)/node/node.exe
endif
RUN := $(NODE) scripts/run.mjs --target $(TARGET_PLATFORM) --edition $(RUNTIME_EDITION)
TAURI_BUILD_ARGS := --no-bundle
BUILD_RUNTIME_TARGET := runtime
BUILD_RELEASE_CHECK_TARGET := release-version-check
ifneq ($(findstring darwin-,$(TARGET_PLATFORM)),)
TAURI_BUILD_ARGS := --bundles app,dmg
BUILD_RUNTIME_TARGET := runtime-release
BUILD_RELEASE_CHECK_TARGET := release-check
else ifneq ($(findstring linux-,$(TARGET_PLATFORM)),)
TAURI_BUILD_ARGS := --bundles appimage
endif
TOOLS_STAMP := $(TOOLS_DIR)/.installed.json
DEP_STAMP := $(BUILD_DIR)/stamps/$(TARGET_PLATFORM)/dep.json
LLAMA_STAMP := $(BUILD_DIR)/llama/$(TARGET_PLATFORM)/.source.json
PAYLOAD_MANIFEST := $(BUILD_DIR)/runtime/$(TARGET_PLATFORM)/$(RUNTIME_EDITION)/payload/manifest.json
RUNTIME_CHECK_STAMP := $(BUILD_DIR)/runtime/$(TARGET_PLATFORM)/$(RUNTIME_EDITION)/payload/.checked.json
RUNTIME_ARCHIVE := $(BUILD_DIR)/runtime/$(TARGET_PLATFORM)/$(RUNTIME_EDITION)/local-dsh-runtime-$(TARGET_PLATFORM)-$(RUNTIME_EDITION).tar.gz
RUNTIME_OUTER_MANIFEST := $(RUNTIME_ARCHIVE).manifest.json
PLUGIN_STAMP := $(BUILD_DIR)/stamps/$(TARGET_PLATFORM)/plugin.json
ifeq ($(RUNTIME_EDITION),full)
RUNTIME_LLAMA_DEPS := $(LLAMA_STAMP) $(RUNTIME_SOURCE_DIR)/llama-checksums.json
endif

.PHONY: help tools lock dep plugin llama-stage runtime-stage runtime-check runtime-sign runtime-pack runtime-release runtime release-version-check release-check dmg-notarize website-dmg dev build build-full build-all check clean clean-runtime clean-tools

help:
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

tools: ## 下载并校验仓库私有 Node，再安装固定版本 pnpm

tools: $(TOOLS_STAMP)

$(TOOLS_STAMP): $(RUNTIME_SOURCE_DIR)/package.json $(RUNTIME_SOURCE_DIR)/node-checksums.json scripts/bootstrap-tools.sh scripts/detect-target.sh
	@bash scripts/bootstrap-tools.sh "$(TARGET_PLATFORM)" "$(BUILD_DIR)"

lock: tools ## 更新根目录和桌面 runtime 的 pnpm lockfile
	@$(RUN) lock

dep: $(DEP_STAMP) ## 使用仓库私有 Node/pnpm 安装 workspace 构建依赖

$(DEP_STAMP): $(TOOLS_STAMP) package.json pnpm-workspace.yaml apps/website/package.json packages/local-dsh/package.json pnpm-lock.yaml scripts/run.mjs
	@$(RUN) dep

plugin: $(PLUGIN_STAMP) ## 构建 DSH Host + React Client 插件

$(PLUGIN_STAMP): $(DEP_STAMP) LICENSE NOTICE packages/local-dsh/package.json packages/local-dsh/cordis.patch.yml packages/local-dsh/tsconfig.json $(shell find packages/local-dsh/src packages/local-dsh/scripts -type f)
	@$(RUN) plugin-build

llama-stage: $(LLAMA_STAMP) ## 下载、校验并 staging 当前平台 llama.cpp

$(LLAMA_STAMP): $(TOOLS_STAMP) $(RUNTIME_SOURCE_DIR)/llama-checksums.json scripts/run.mjs
	@$(RUN) llama-stage

runtime-stage: $(PAYLOAD_MANIFEST) ## 安装 DSH 并组装可搬运 runtime payload

$(PAYLOAD_MANIFEST): $(DEP_STAMP) $(PLUGIN_STAMP) $(RUNTIME_LLAMA_DEPS) $(RUNTIME_SOURCE_DIR)/package.json $(RUNTIME_SOURCE_DIR)/pnpm-lock.yaml $(RUNTIME_SOURCE_DIR)/pnpm-workspace.yaml $(RUNTIME_SOURCE_DIR)/node-checksums.json LICENSE NOTICE THIRD_PARTY_NOTICES.md scripts/run.mjs
	@$(RUN) runtime-stage

runtime-check: $(RUNTIME_CHECK_STAMP) ## 对 payload 做入口、版本、链接和动态库检查

$(RUNTIME_CHECK_STAMP): $(PAYLOAD_MANIFEST) scripts/run.mjs
	@$(RUN) runtime-check

runtime-sign: runtime-check ## 使用 Developer ID 逐项签名 macOS runtime 内的 Mach-O
	@$(RUN) runtime-sign

runtime-pack: $(RUNTIME_ARCHIVE) $(RUNTIME_OUTER_MANIFEST) ## 将 payload 归档并生成外层 manifest

$(RUNTIME_ARCHIVE) $(RUNTIME_OUTER_MANIFEST): $(RUNTIME_CHECK_STAMP) scripts/run.mjs
	@$(RUN) runtime-pack

runtime: runtime-pack ## 生成当前平台可嵌入 Tauri 的完整 runtime

runtime-release: runtime-sign ## 签名并重新归档 macOS 分发 runtime
	@$(RUN) runtime-pack

check: runtime dep ## 执行前端、Rust 和 runtime smoke checks
	@$(RUN) check

dev: runtime dep ## 启动 Tauri，并热更新本地模型插件的 Host/Client bundle
	@$(RUN) dev

release-version-check: $(TOOLS_STAMP) ## 要求 HEAD 带唯一 SemVer Tag 且工作区干净
	@$(RUN) release-version

release-check: release-version-check ## 检查 macOS 发行版本、签名和公证环境变量
	@set -euo pipefail; \
	require_value() { if [[ -z "$$2" ]]; then echo "Missing $$1 in Makefile.local" >&2; exit 1; fi; }; \
	require_value APPLE_SIGNING_IDENTITY "$${APPLE_SIGNING_IDENTITY:-}"; \
	require_value APPLE_API_ISSUER "$${APPLE_API_ISSUER:-}"; \
	require_value APPLE_API_KEY "$${APPLE_API_KEY:-}"; \
	require_value APPLE_API_KEY_PATH "$${APPLE_API_KEY_PATH:-}"; \
	if [[ ! "$$APPLE_API_ISSUER" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$$ ]]; then \
		echo "APPLE_API_ISSUER must be the UUID shown above the App Store Connect Team Keys table" >&2; exit 1; \
	fi; \
	if [[ ! -f "$$APPLE_API_KEY_PATH" ]]; then echo "APPLE_API_KEY_PATH is not a file: $$APPLE_API_KEY_PATH" >&2; exit 1; fi

dmg-notarize: export LOCAL_DSH_RELEASE_BUILD := 1
dmg-notarize: release-check ## 公证并 stapling 已生成的 macOS DMG
	@$(RUN) dmg-notarize

website-dmg: export LOCAL_DSH_RELEASE_BUILD := 1
website-dmg: release-version-check ## 将已公证 DMG 复制到网站静态资源目录
	@$(RUN) website-dmg

build: export LOCAL_DSH_RELEASE_BUILD := 1
build: $(BUILD_RELEASE_CHECK_TARGET) $(BUILD_RUNTIME_TARGET) dep ## 按平台默认 edition 构建分发产物
	@$(RUN) tauri build $(TAURI_BUILD_ARGS)
ifneq ($(findstring darwin-,$(TARGET_PLATFORM)),)
	@$(RUN) dmg-notarize
	@$(RUN) website-dmg
endif

build-full: ## 构建当前平台的完整版
	@$(MAKE) --no-print-directory build TARGET_PLATFORM=$(TARGET_PLATFORM) RUNTIME_EDITION=full

build-all: ## 顺序构建 Windows x64 精简版与完整版
	@if [[ "$(TARGET_PLATFORM)" != "win32-x64" ]]; then echo "build-all currently requires TARGET_PLATFORM=win32-x64" >&2; exit 1; fi
	@$(MAKE) --no-print-directory build TARGET_PLATFORM=win32-x64 RUNTIME_EDITION=lite
	@$(MAKE) --no-print-directory build TARGET_PLATFORM=win32-x64 RUNTIME_EDITION=full

clean-runtime: ## 仅删除当前平台生成的 runtime
	@bash scripts/clean.sh "$(CURDIR)" "$(TARGET_PLATFORM)" runtime

clean-tools: ## 仅删除当前平台仓库私有工具链
	@bash scripts/clean.sh "$(CURDIR)" "$(TARGET_PLATFORM)" tools

clean: ## 删除本项目 .build 和桌面端 Rust target
	@bash scripts/clean.sh "$(CURDIR)" "$(TARGET_PLATFORM)" all
