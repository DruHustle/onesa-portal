/** Public dates are stored in UTC and shown as a Heidelberg calendar date, e.g. "16 Oct 2026" or "16. Okt. 2026". */
export function publicDate(value: string | Date, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Berlin',
  }).format(typeof value === 'string' ? new Date(value) : value);
}
