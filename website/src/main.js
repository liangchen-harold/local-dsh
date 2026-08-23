import './styles.css';
import { initAnalytics } from './analytics.js';
import { initShaderBackground } from './shader-background.js';

initAnalytics();

const translations = {
  zh: {
    title: 'Local DSH — 本地运行的 DeepSeek Harness',
    descriptionMeta: 'Local DSH 是基于 DeepSeek Harness 构建、支持端侧模型推理的开源桌面客户端。',
    disclaimerButtonLabel: '查看社区项目说明',
    disclaimerText: 'Local DSH 是由社区独立维护的开源项目，非 DeepSeek 官方产品，与 DeepSeek 无隶属或背书关系。',
    description: '基于 DeepSeek Harness 构建的开源本地客户端。\u200B无需\u200B复杂配置，\u200B下载即运行。\u200B支持端侧模型推理，\u200B数据不出本地。',
    downloadMacos: '下载 macOS 版',
    benefitsLabel: 'Local DSH 优势',
    benefitLocal: '端侧模型加速',
    benefitReady: '无需配置环境',
    benefitOpen: '兼容 DSH 插件',
    previewLabel: 'Local DSH 产品界面预览',
    newChat: '新对话',
    recent: '最近',
    conversationOne: '规划本地开发环境',
    conversationTwo: '整理项目说明',
    settings: '设置',
    workspace: '本地工作区',
    privateSession: '私人会话',
    modelReady: '本地模型已就绪',
    welcomeTitle: '今天想一起完成什么？',
    welcomeDescription: '在自己的电脑上，与 DeepSeek 安全、流畅地协作。',
    suggestionOne: '分析一个项目',
    suggestionTwo: '编写和解释代码',
    composerPlaceholder: '向 Local DSH 发送消息…',
    languageMenuLabel: '选择语言',
    downloadPending: '下载文件还未接入，这一版先确认视觉方向。',
  },
  en: {
    title: 'Local DSH — DeepSeek Harness, running locally',
    descriptionMeta: 'Local DSH is an open-source desktop client built on DeepSeek Harness with on-device model inference.',
    disclaimerButtonLabel: 'View community project notice',
    disclaimerText: 'Local DSH is an independently maintained open-source community project. It is not an official DeepSeek product and has no affiliation with or endorsement from DeepSeek.',
    description: 'An open-source local client built on DeepSeek Harness. No complex setup—just download and run. Supports on-device model inference, so your data stays local.',
    downloadMacos: 'Download macOS',
    benefitsLabel: 'Local DSH benefits',
    benefitLocal: 'On-device model acceleration',
    benefitReady: 'Zero environment setup',
    benefitOpen: 'Works with DSH plugins',
    previewLabel: 'Local DSH product interface preview',
    newChat: 'New chat',
    recent: 'RECENT',
    conversationOne: 'Plan a local dev setup',
    conversationTwo: 'Organize project notes',
    settings: 'Settings',
    workspace: 'Local workspace',
    privateSession: 'Private session',
    modelReady: 'LOCAL MODEL READY',
    welcomeTitle: 'What would you like to build?',
    welcomeDescription: 'Work with DeepSeek smoothly and privately on your own machine.',
    suggestionOne: 'Analyze a project',
    suggestionTwo: 'Write and explain code',
    composerPlaceholder: 'Message Local DSH…',
    languageMenuLabel: 'Select language',
    downloadPending: 'Download files are not connected yet. This build is for visual review.',
  },
};

const languageToggle = document.querySelector('#language-toggle');
const languagePicker = document.querySelector('.language-picker');
const languageOptionsPanel = document.querySelector('#language-options');
const languageOptions = [...document.querySelectorAll('.language-option')];
const toast = document.querySelector('#toast');
const descriptionMeta = document.querySelector('meta[name="description"]');
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const disclaimer = document.querySelector('.disclaimer');
const disclaimerTrigger = document.querySelector('#disclaimer-trigger');
const shaderBackground = document.querySelector('#shader-background');
const previewImage = document.querySelector('#app-screenshot');

let locale = localStorage.getItem('local-dsh-locale');
if (!translations[locale]) {
  locale = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function applyLocale(nextLocale) {
  locale = nextLocale;
  const copy = translations[locale];

  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = copy.title;
  descriptionMeta.setAttribute('content', copy.descriptionMeta);

  document.querySelectorAll('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (copy[key]) element.textContent = copy[key];
  });

  document.querySelectorAll('[data-i18n-aria-label]').forEach((element) => {
    const key = element.dataset.i18nAriaLabel;
    if (copy[key]) element.setAttribute('aria-label', copy[key]);
  });

  document.querySelectorAll('[data-i18n-alt]').forEach((element) => {
    const key = element.dataset.i18nAlt;
    if (copy[key]) element.setAttribute('alt', copy[key]);
  });

  previewImage.src = locale === 'zh'
    ? '/assets/screenshot-cn-ns.png'
    : '/assets/screenshot-en-ns.png';

  languageOptions.forEach((option) => {
    option.setAttribute('aria-checked', String(option.dataset.locale === locale));
  });
  localStorage.setItem('local-dsh-locale', locale);
}

function setLanguageMenuOpen(isOpen, focusTarget) {
  languageToggle.setAttribute('aria-expanded', String(isOpen));
  languageOptionsPanel.hidden = !isOpen;
  if (isOpen && focusTarget) focusTarget.focus();
}

languageToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  setLanguageMenuOpen(languageOptionsPanel.hidden);
});

languageToggle.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const selectedIndex = Math.max(0, languageOptions.findIndex((option) => option.dataset.locale === locale));
  const targetIndex = event.key === 'ArrowDown' ? selectedIndex : (selectedIndex - 1 + languageOptions.length) % languageOptions.length;
  setLanguageMenuOpen(true, languageOptions[targetIndex]);
});

languageOptions.forEach((option) => {
  option.addEventListener('click', (event) => {
    event.stopPropagation();
    applyLocale(option.dataset.locale);
    setLanguageMenuOpen(false);
    languageToggle.focus();
  });
});

languageOptionsPanel.addEventListener('keydown', (event) => {
  const currentIndex = languageOptions.indexOf(document.activeElement);
  let nextIndex;

  if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % languageOptions.length;
  if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + languageOptions.length) % languageOptions.length;
  if (event.key === 'Home') nextIndex = 0;
  if (event.key === 'End') nextIndex = languageOptions.length - 1;

  if (nextIndex === undefined) return;
  event.preventDefault();
  languageOptions[nextIndex].focus();
});

languagePicker.addEventListener('focusout', () => {
  requestAnimationFrame(() => {
    if (!languagePicker.contains(document.activeElement)) setLanguageMenuOpen(false);
  });
});

function setDisclaimerOpen(isOpen) {
  disclaimer.classList.toggle('is-open', isOpen);
  disclaimerTrigger.setAttribute('aria-expanded', String(isOpen));
}

disclaimerTrigger.addEventListener('click', (event) => {
  event.stopPropagation();
  setDisclaimerOpen(!disclaimer.classList.contains('is-open'));
});

document.addEventListener('click', (event) => {
  if (!disclaimer.contains(event.target)) setDisclaimerOpen(false);
  if (!languagePicker.contains(event.target)) setLanguageMenuOpen(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;

  if (!languageOptionsPanel.hidden) {
    setLanguageMenuOpen(false);
    languageToggle.focus();
  }

  if (disclaimer.classList.contains('is-open')) {
    setDisclaimerOpen(false);
    disclaimerTrigger.focus();
  }
});

let toastTimer;
document.querySelectorAll('.download-button').forEach((button) => {
  button.addEventListener('click', (event) => {
    event.preventDefault();
    window.clearTimeout(toastTimer);
    toast.textContent = translations[locale].downloadPending;
    toast.classList.add('is-visible');
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2800);
  });
});

const preview = document.querySelector('#app-preview');
const visualStage = document.querySelector('.visual-stage');
const pageShell = document.querySelector('.page-shell');
const cursorGlow = document.querySelector('#cursor-glow');

if (window.matchMedia('(pointer: fine)').matches && !prefersReducedMotion.matches) {
  let pointerX = window.innerWidth * 0.7;
  let pointerY = window.innerHeight * 0.42;
  let renderedX = pointerX;
  let renderedY = pointerY;
  let backgroundFrame;

  const renderBackground = () => {
    renderedX += (pointerX - renderedX) * 0.55;
    renderedY += (pointerY - renderedY) * 0.55;

    const driftX = (renderedX / window.innerWidth - 0.5) * 34;
    const driftY = (renderedY / window.innerHeight - 0.5) * 24;
    pageShell.style.setProperty('--pointer-x', `${renderedX.toFixed(1)}px`);
    pageShell.style.setProperty('--pointer-y', `${renderedY.toFixed(1)}px`);
    pageShell.style.setProperty('--drift-x', `${driftX.toFixed(1)}px`);
    pageShell.style.setProperty('--drift-y', `${driftY.toFixed(1)}px`);
    pageShell.style.setProperty('--star-far-x', `${(driftX * 0.22).toFixed(1)}px`);
    pageShell.style.setProperty('--star-far-y', `${(driftY * 0.22).toFixed(1)}px`);
    pageShell.style.setProperty('--star-near-x', `${(driftX * 0.52).toFixed(1)}px`);
    pageShell.style.setProperty('--star-near-y', `${(driftY * 0.52).toFixed(1)}px`);
    cursorGlow.style.transform = `translate3d(${renderedX.toFixed(1)}px, ${renderedY.toFixed(1)}px, 0)`;

    if (Math.abs(pointerX - renderedX) > 0.2 || Math.abs(pointerY - renderedY) > 0.2) {
      backgroundFrame = requestAnimationFrame(renderBackground);
    } else {
      backgroundFrame = undefined;
    }
  };

  window.addEventListener('pointermove', (event) => {
    pointerX = event.clientX;
    pointerY = event.clientY;
    cursorGlow.classList.add('is-active');
    if (!backgroundFrame) backgroundFrame = requestAnimationFrame(renderBackground);
  }, { passive: true });

  document.documentElement.addEventListener('mouseleave', () => {
    cursorGlow.classList.remove('is-active');
  });

  visualStage.addEventListener('pointermove', (event) => {
    const bounds = visualStage.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    preview.style.setProperty('--rotate-x', `${(-y * 1.2).toFixed(2)}deg`);
    preview.style.setProperty('--rotate-y', `${(x * 1.8).toFixed(2)}deg`);
  });

  visualStage.addEventListener('pointerleave', () => {
    preview.style.setProperty('--rotate-x', '0deg');
    preview.style.setProperty('--rotate-y', '0deg');
  });
}

applyLocale(locale);
initShaderBackground(shaderBackground, prefersReducedMotion);
