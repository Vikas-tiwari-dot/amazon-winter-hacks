import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.js';
import hi from './hi.js';
import hinglish from './hinglish.js';

// UI languages actually implemented: English, Hindi (Devanagari) and Hinglish.
// To add another language: create a dictionary file here and register it below.
export const UI_LANGUAGES = [
  { code: 'hinglish', label: 'Hinglish' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'en', label: 'English' },
];

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, hi: { translation: hi }, hinglish: { translation: hinglish } },
  lng: localStorage.getItem('sarathi.ui') || 'hinglish',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export function setUiLanguage(code) {
  localStorage.setItem('sarathi.ui', code);
  i18n.changeLanguage(code);
  document.documentElement.lang = code === 'en' ? 'en' : 'hi';
}

export default i18n;
