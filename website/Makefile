SHELL := /bin/bash
.DEFAULT_GOAL := help

PNPM ?= pnpm
UMAMI_HOST_URL ?= https://cloud.umami.is
UMAMI_WEBSITE_ID ?=

-include Makefile.local

export VITE_UMAMI_HOST_URL := $(UMAMI_HOST_URL)
export VITE_UMAMI_WEBSITE_ID := $(UMAMI_WEBSITE_ID)

.PHONY: help dep dev build preview

help:
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-12s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

dep: ## 安装官网依赖
	@"$(PNPM)" install --frozen-lockfile

dev: ## 启动官网开发服务器
	@"$(PNPM)" dev

build: ## 注入本地配置并构建官网
	@"$(PNPM)" build
	-(cd ops && make sync-website)

preview: ## 预览官网构建产物
	@"$(PNPM)" preview
