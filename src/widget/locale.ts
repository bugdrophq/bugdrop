export function widgetLocaleSetting(script: HTMLScriptElement | null): string {
  return script?.dataset.locale || document.documentElement.lang;
}

export function resolveWidgetLocale<Locale extends string>(
  raw: string | undefined | null,
  locales: Readonly<Record<Locale, unknown>> & { readonly en: unknown }
): Locale | 'en' {
  if (!raw) return 'en';
  const normalized = raw.replace(/_/g, '-');
  let key = normalized.toLowerCase().split('-')[0];

  // Chinese needs script and region information: bare zh and Traditional Chinese are unsupported.
  if (key === 'zh') {
    key = '';
    try {
      const locale = new Intl.Locale(normalized);
      if (
        locale.language === 'zh' &&
        (locale.script === 'Hans' || (!locale.script && locale.region === 'CN'))
      )
        key = 'zh-CN';
    } catch {
      // Invalid tags use the same unsupported-locale fallback below.
    }
  }
  if (Object.prototype.hasOwnProperty.call(locales, key)) return key as Locale;
  console.warn(`[BugDrop] Unsupported data-locale "${raw}"; falling back to English.`);
  return 'en';
}
