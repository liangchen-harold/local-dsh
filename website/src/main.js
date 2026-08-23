import './styles.css';
import { initAnalytics } from './analytics.js';
import { localeFromPath, translations } from './locales.js';
import { initShaderBackground } from './shader-background.js';

initAnalytics();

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

let locale = localeFromPath(window.location.pathname);

function applyLocale(nextLocale) {
  locale = nextLocale;
  const copy = translations[locale];

  document.documentElement.lang = copy.lang;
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

  document.querySelectorAll('[data-i18n-src]').forEach((element) => {
    const key = element.dataset.i18nSrc;
    if (copy[key]) element.setAttribute('src', copy[key]);
  });

  languageOptions.forEach((option) => {
    option.setAttribute('aria-checked', String(option.dataset.locale === locale));
  });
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
    setLanguageMenuOpen(false);
    if (option.dataset.locale === locale) {
      event.preventDefault();
      languageToggle.focus();
    }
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
