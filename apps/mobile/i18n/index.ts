import { secureStorage } from '../services/platform';
import { HI } from './hi';

export type Lang = 'en' | 'hi';
const KEY = 'ui.lang';

let lang: Lang = 'en';
const listeners = new Set<() => void>();
const cache = new Map<string, string>();
const missingSeen = new Set<string>(); // development only: lists texts that have no Hindi yet

export const getLang = (): Lang => lang;

/** Subscribe to language changes (used by the root layout to redraw the app). */
export function onLangChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function loadLang(): Promise<Lang> {
  try {
    const v = await secureStorage.get(KEY);
    if (v === 'hi' || v === 'en') lang = v;
  } catch {
    /* default English */
  }
  cache.clear();
  listeners.forEach((f) => f());
  return lang;
}

export async function setLang(next: Lang): Promise<void> {
  lang = next;
  cache.clear();
  try {
    await secureStorage.set(KEY, next);
  } catch {
    /* the choice still applies for this session */
  }
  listeners.forEach((f) => f());
}

// ---------------------------------------------------------------------------------------------------------------------
// Translation by English text (gettext style). The catalog maps an English sentence to Hindi. A sentence with changing parts
// is written with {} for each part, e.g. 'Pay {}' -> 'भुगतान करें: {}'. The Hindi text may reorder with {1}, {2}.
// Strings that are not in the catalog are shown as they are (English), so a missing entry never breaks a screen.
// ---------------------------------------------------------------------------------------------------------------------

interface Pattern {
  re: RegExp;
  out: string;
  weight: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns: Pattern[] = Object.entries(HI)
  .filter(([k]) => k.includes('{}'))
  .map(([k, out]) => {
    const parts = k.split('{}');
    return { re: new RegExp(`^${parts.map(escapeRe).join('(.+?)')}$`, 's'), out, weight: k.replace(/\{\}/g, '').length };
  })
  .sort((a, b) => b.weight - a.weight);

const HI_MONTHS = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Month name for display: 'Dec' in English, 'दिसंबर' in Hindi. `index` is 0-11. */
export const monthName = (index: number): string => (lang === 'hi' ? HI_MONTHS[index] : EN_MONTHS[index]);

/** Words and month names inside text the server builds from parts (e.g. reminder lists). */
function loose(text: string): string {
  let s = text;
  EN_MONTHS.forEach((m, i) => (s = s.replace(new RegExp(`\\b${m} (\\d{4})\\b`, 'g'), `${HI_MONTHS[i]} $1`)));
  return s
    .replace(/\bcontribution\b/g, 'योगदान')
    .replace(/\bloan\b/g, 'लोन')
    .replace(/\bRs (\d)/g, '₹$1');
}

function translate(text: string): string {
  const exact = HI[text];
  if (exact !== undefined && !text.includes('{}')) return exact;
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (!m) continue;
    const caps = m.slice(1).map((c) => t(c));
    let n = 0;
    return p.out.replace(/\{(\d*)\}/g, (_, d) => caps[(d ? Number(d) : ++n) - 1] ?? '');
  }
  if (text.includes(' · ')) return text.split(' · ').map(t).join(' · ');
  return text;
}

/** Translate an English text for display. English mode returns it untouched. Safe to call on any string. */
export function t(text: string | null | undefined): string {
  if (text === null || text === undefined || text === '' || lang === 'en') return text ?? '';
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  let out = translate(text);
  if (out === text) out = loose(text); // server-built lists: translate the known words and months
  if (__DEV__ && out === text && /[A-Za-z]{3}/.test(text) && !missingSeen.has(text)) {
    missingSeen.add(text);
    console.log(`[i18n-missing] ${text}`);
  }
  cache.set(text, out);
  return out;
}

import { Alert as RNAlert, AlertButton, AlertOptions } from 'react-native';

/** Alert.alert with the title, message and button labels translated. */
export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
    RNAlert.alert(t(title), message === undefined ? undefined : t(message), buttons?.map((b) => ({ ...b, text: b.text ? t(b.text) : b.text })), options);
  },
};
