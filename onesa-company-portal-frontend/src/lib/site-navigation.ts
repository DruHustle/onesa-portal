export type SiteLocale = 'en' | 'de';

/** Sections shown in the primary header navigation, in display order. */
export const primarySections = ['about', 'products', 'technology', 'careers', 'contact'] as const;
export type PrimarySection = typeof primarySections[number];

/** Query parameters that survive a language switch, each bounded to 200 characters. */
const carriedParameters = ['topic', 'q', 'category', 'page'] as const;

/** The primary section that contains the current path, including its detail pages. */
export function activeSection(path: string, locale: SiteLocale): PrimarySection | null {
  const match = /^\/(en|de)\/([a-z-]+)(?:\/|$)/.exec(path);
  if (!match || match[1] !== locale) return null;
  return (primarySections as readonly string[]).includes(match[2]) ? match[2] as PrimarySection : null;
}

/** The same page in the other language. The root homepage is English; /de is German. */
export function languageSwitchPath(path: string, locale: SiteLocale, search: {get(key: string): string | null}): string {
  const next: SiteLocale = locale === 'en' ? 'de' : 'en';
  const nextPath = ['/', '/en', '/de'].includes(path)
    ? (next === 'en' ? '/' : '/de')
    : path.replace(/^\/(en|de)/, `/${next}`);
  const carried = new URLSearchParams();
  for (const key of carriedParameters) {
    const value = search.get(key);
    if (value) carried.set(key, value.slice(0, 200));
  }
  return nextPath + (carried.size ? '?' + carried.toString() : '');
}
