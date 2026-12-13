/** Keep the careers guide useful independently of the live vacancy feed. */
export const careers = {
  en: {
    work: 'What we build in Heidelberg',
    description: 'At Onesa UG, we develop industrial software, AI tools and robotics applications. Our work ranges from showing operators how equipment is running to helping engineers find answers in technical documents.',
    products: 'Explore our products',
    apply: 'How to apply',
    instructions: 'When a position opens, select the listing below to review the role and use its application form. Have a PDF version of your CV ready. You can also describe a project that relates to the role.',
    privacy: 'How we handle application data',
    listings: 'Current openings',
  },
  de: {
    work: 'Was wir in Heidelberg entwickeln',
    description: 'Bei Onesa UG entwickeln wir Industriesoftware, KI-Werkzeuge und Anwendungen für die Robotik. Unsere Software zeigt zum Beispiel den Zustand von Maschinen an und hilft Fachleuten, Antworten in technischen Unterlagen zu finden.',
    products: 'Unsere Produkte entdecken',
    apply: 'So bewerben Sie sich',
    instructions: 'Sobald eine Stelle ausgeschrieben ist, können Sie die Anzeige unten öffnen. Dort finden Sie die Aufgaben und das Bewerbungsformular. Halten Sie Ihren Lebenslauf als PDF bereit. Sie können auch ein Projekt beschreiben, das zur Stelle passt.',
    privacy: 'Datenschutz bei Bewerbungen',
    listings: 'Aktuelle Stellenangebote',
  },
} as const;

export function careersStatus(locale: keyof typeof careers, total: number | undefined, filtered: boolean) {
  if (total === undefined) return locale === 'en'
    ? 'We could not load the vacancies. Please try again later.'
    : 'Die Stellenangebote konnten nicht geladen werden. Bitte versuchen Sie es später erneut.';
  if (filtered || total > 0) return locale === 'en'
    ? 'No vacancies match this search or page.'
    : 'Für diese Suche oder Seite gibt es keine passenden Stellen.';
  return locale === 'en'
    ? 'There are currently no open positions. Check this page for future vacancies.'
    : 'Aktuell sind keine Stellen ausgeschrieben. Neue Stellenangebote finden Sie auf dieser Seite.';
}
