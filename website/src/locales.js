export const siteOrigin = 'https://localdsh.com';

export const localeOrder = ['zh', 'en'];

export const translations = {
  zh: {
    lang: 'zh-CN',
    path: '/',
    ogLocale: 'zh_CN',
    ogLocaleAlternate: 'en_US',
    title: 'Local DSH — DeepSeek Harness 本地 AI Agent 客户端',
    descriptionMeta: 'Local DSH 是面向 macOS 的开源 DeepSeek Harness 本地 AI Agent 客户端，集成 Agent Loop、DSH 插件和 llama.cpp 端侧模型推理，下载即运行，数据留在本机。',
    socialDescription: '面向 macOS 的开源 DeepSeek Harness 本地 AI Agent 客户端，集成 Agent Loop、DSH 插件与 llama.cpp 端侧模型推理。',
    alternateName: 'DeepSeek Harness 本地客户端',
    disclaimerButtonLabel: '查看社区项目说明',
    disclaimerText: 'Local DSH 是由社区独立维护的开源项目，非 DeepSeek 官方产品，与 DeepSeek 无隶属或背书关系。',
    description: '基于 DeepSeek Harness 构建的开源本地 AI Agent 客户端。\u200B内置 Agent Loop 与端侧模型推理，\u200B无需复杂配置，\u200B下载即运行，\u200B数据不出本地。',
    downloadMacos: '下载 macOS 版',
    benefitsLabel: 'Local DSH 优势',
    benefitLocal: '端侧模型加速',
    benefitReady: '无需配置环境',
    benefitOpen: '兼容 DSH 插件',
    previewLabel: 'Local DSH 产品界面预览',
    screenshot: '/assets/screenshot-cn-ns.png',
    languageMenuLabel: '选择语言',
    downloadPending: '下载文件还未接入，这一版先确认视觉方向。',
    keywords: [
      'Local DSH',
      'DeepSeek Harness',
      'AI Agent',
      'Agent Loop',
      'Agent Harness',
      '本地大模型',
      'Local LLM',
      '端侧模型推理',
      'llama.cpp',
      'GGUF',
      'DSH 插件',
      'macOS',
    ],
    featureList: [
      '使用 DeepSeek Harness Agent Loop 运行本地 AI Agent',
      '使用 llama.cpp 进行本地 LLM 与 GGUF 模型推理',
      '兼容 DSH 插件',
      '本地保存模型推理数据',
    ],
  },
  en: {
    lang: 'en',
    path: '/en/',
    ogLocale: 'en_US',
    ogLocaleAlternate: 'zh_CN',
    title: 'Local DSH — Local AI Agent Client for DeepSeek Harness',
    descriptionMeta: 'Local DSH is an open-source macOS client for local AI agents, built on DeepSeek Harness with the Agent Loop, DSH plugins, and on-device llama.cpp inference.',
    socialDescription: 'An open-source macOS client for local AI agents, built on DeepSeek Harness with the Agent Loop, DSH plugins, and on-device llama.cpp inference.',
    alternateName: 'Local DeepSeek Harness Client',
    disclaimerButtonLabel: 'View community project notice',
    disclaimerText: 'Local DSH is an independently maintained open-source community project. It is not an official DeepSeek product and has no affiliation with or endorsement from DeepSeek.',
    description: 'An open-source client for local AI agents, built on DeepSeek Harness. The Agent Loop and on-device model inference are built in—no complex setup. Download and run, with your data kept local.',
    downloadMacos: 'Download for macOS',
    benefitsLabel: 'Local DSH benefits',
    benefitLocal: 'On-device acceleration',
    benefitReady: 'Zero environment setup',
    benefitOpen: 'Works with DSH plugins',
    previewLabel: 'Local DSH product interface preview',
    screenshot: '/assets/screenshot-en-ns.png',
    languageMenuLabel: 'Select language',
    downloadPending: 'Download files are not connected yet. This build is for visual review.',
    keywords: [
      'Local DSH',
      'DeepSeek Harness',
      'AI agents',
      'Agent Loop',
      'Agent Harness',
      'local LLM',
      'local AI',
      'on-device model inference',
      'llama.cpp',
      'GGUF',
      'DSH plugins',
      'macOS',
    ],
    featureList: [
      'Run local AI agents with the DeepSeek Harness Agent Loop',
      'Local LLM and GGUF model inference with llama.cpp',
      'DSH plugin compatibility',
      'Local model inference data',
    ],
  },
};

export function localeFromPath(pathname) {
  return /^\/en(?:\/|$)/.test(pathname) ? 'en' : 'zh';
}

export function absoluteUrl(pathname) {
  return new URL(pathname, siteOrigin).href;
}
