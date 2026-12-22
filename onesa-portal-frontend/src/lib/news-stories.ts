/* Visual story copy for published news articles, in English and German.
 * Every figure here restates the published article or its qualification report.
 * Illustrations and simulated data say so on screen. No imports: unit-tested with node --test. */
export type StoryLocale = 'en' | 'de';
export const factorySlug = 'smart-factories-in-germany';
export const searchSlug = 'semantic-search-industrial-knowledge';
export const inceptionSlug = 'onesa-joins-nvidia-inception';
/** The CMS image the Inception announcement was published with; a local, compressed copy replaces it only while it is unchanged. */
export const inceptionImageId = 'cc5bfc49-e74c-459f-be90-05b1202a52a8';
export const storySlugs = [factorySlug, searchSlug, inceptionSlug] as const;
export type StorySlug = typeof storySlugs[number];
export function isStorySlug(slug: string): slug is StorySlug { return (storySlugs as readonly string[]).includes(slug); }

export type Fact = {value: string; label: string};
export type ImageAsset = {base: string; widths: readonly number[]; width: number; height: number; fit?: 'cover' | 'contain'};
export const storyImages = {
  industrial: {base: '/images/industry-industrial', widths: [480, 960], width: 960, height: 640},
  robot: {base: '/images/robot-concept', widths: [640, 1280], width: 1280, height: 853},
  inception: {base: '/images/onesa-inception', widths: [1024, 2048], width: 2048, height: 682, fit: 'contain'},
} as const satisfies Record<string, ImageAsset>;

/** About 225 words a minute, never less than one minute. */
export function readingMinutes(body: string): number {
  return Math.max(1, Math.ceil(body.trim().split(/\s+/).filter(Boolean).length / 225));
}

export const articleUi = {
  en: {glance: 'At a glance', minRead: 'min read', updated: 'Updated', illustration: 'Illustration', keepReading: 'Keep reading', allNews: 'All news', copy: 'Copy link', copied: 'Link copied', share: 'Share on LinkedIn', shareLabel: 'Share this article'},
  de: {glance: 'Auf einen Blick', minRead: 'Min. Lesezeit', updated: 'Aktualisiert', illustration: 'Illustration', keepReading: 'Weiterlesen', allNews: 'Alle Neuigkeiten', copy: 'Link kopieren', copied: 'Link kopiert', share: 'Auf LinkedIn teilen', shareLabel: 'Diesen Artikel teilen'},
} as const;

type Cover = {alt: string; caption: string};
type Scenario = {name: string; value: string; time: string; status: string; note: string};
export type FactoryCopy = {
  cover: Cover; facts: Fact[];
  compressor: {label: string; title: string; choose: string; unit: string; noSamples: string; scenarios: Scenario[]};
  anatomy: {label: string; title: string; intro: string; equipment: string; age: string; parts: {name: string; text: string}[]};
  flow: {label: string; title: string; groups: [string, string]; steps: {title: string; text: string}[]; guard: string};
  pilot: {label: string; title: string; scenarios: {tag: string; title: string; text: string}[]; questionsTitle: string; questions: string[]; cta: string};
};
export type SearchCopy = {
  cover: Cover & {query: string; passage: string; near: string; far: [string, string]};
  facts: Fact[];
  compare: {label: string; title: string; choose: string; modes: [string, string]; queryLabel: string; query: string; passageLabel: string; passage: string; results: [string, string]; explain: [string, string]; footnote: string};
  setup: {label: string; title: string; tiles: Fact[]; note: string};
  benchmark: {label: string; title: string; choose: string; firstSuffix: string; key: string; runs: {name: string; score: number; text: string}[]; misses: string};
  limits: {label: string; title: string; measures: string; measuresText: string; excludes: string; excludesText: string; nextTitle: string; next: string[]; source: string};
};
export type InceptionCopy = {
  cover: Cover; facts: Fact[];
  lab: {label: string; choose: string; proposed: string; areas: {name: string; title: string; text: string; test: string; href: string; link: string}[]};
  measures: {label: string; title: string; items: {icon: 'speed' | 'memory' | 'rank'; title: string; text: string}[]};
  path: {label: string; title: string; constraints: [string, string]; imageAlt: string; caption: string; status: [string, string, string]; steps: {title: string; text: string; state: 0 | 1 | 2}[]};
  membership: {label: string; columns: {title: string; items: string[]}[]};
};

export const factoryCopy: Record<StoryLocale, FactoryCopy> = {
  en: {
    cover: {alt: 'Industrial sensor mounted on stainless-steel process pipework', caption: 'Illustration: a monitoring point on process pipework.'},
    facts: [
      {value: 'The problem', label: 'A silent sensor can look healthy on a dashboard.'},
      {value: 'Our approach', label: 'Show every reading with its equipment, unit and age.'},
      {value: 'Next step', label: 'A proposed pilot with German manufacturers.'},
    ],
    compressor: {label: 'Compressor 01 · Simulated data', title: 'What happened at 09:42?', choose: 'Choose a simulated signal', unit: 'bar', noSamples: 'No samples', scenarios: [
      {name: 'Signal lost', value: '7.0', time: 'Last sample at 09:42', status: 'No data since 09:42', note: 'The last value was 7.0 bar. Three minutes have passed without a new reading. The current pressure is unknown.'},
      {name: 'Pressure falling', value: '5.2', time: 'Updated at 09:45', status: 'Live', note: 'New readings keep arriving. The measured pressure fell from 7.0 to 5.2 bar over three minutes. The trend alone cannot tell us why.'},
      {name: 'Steady pressure', value: '7.0', time: 'Updated at 09:45', status: 'Live', note: 'The latest reading is 7.0 bar. The value looks identical to the signal-loss example, but this time the timestamp is current.'},
    ]},
    anatomy: {label: 'Illustrative panel', title: 'One reading, four answers', intro: 'Select a part of the panel to see what it tells the shift team.', equipment: 'Compressor 01', age: 'Last signal 09:42 · 3 min ago', parts: [
      {name: 'Equipment', text: 'Which machine is this? The panel names the equipment, so the team checks the right compressor.'},
      {name: 'Unit', text: 'The value keeps its unit. 7.0 means bar, not psi or a percentage.'},
      {name: 'Signal age', text: 'When did the reading arrive? An old timestamp warns that the number may no longer be true.'},
      {name: 'History', text: 'Has the pressure changed, or did the reports stop? The history shows the difference.'},
    ]},
    flow: {label: 'From alarm to answer', title: 'The check comes first. The AI comes second.', groups: ['Onesa Factory', 'Proposed AI workflow'], steps: [
      {title: 'Check the signal', text: 'Is the reading current?'},
      {title: 'Search approved instructions', text: 'For this compressor model'},
      {title: 'Read the passage', text: 'With its document revision'},
      {title: 'Compare with the floor', text: 'The engineer decides'},
    ], guard: 'Advisory only. The search prototype has no authority to operate equipment.'},
    pilot: {label: 'Pilot test', title: 'Two signals that look alike', scenarios: [
      {tag: 'Scenario A', title: 'Stale signal', text: 'The connection drops. The last value stays on screen.'},
      {tag: 'Scenario B', title: 'Real pressure change', text: 'Readings keep arriving while the pressure falls.'},
    ], questionsTitle: 'What we want to measure', questions: ['Can the shift team tell them apart?', 'Does the search find the right document revision?'], cta: 'Talk to us about a pilot'},
  },
  de: {
    cover: {alt: 'Industriesensor an Prozessrohrleitungen aus Edelstahl', caption: 'Illustration: ein Messpunkt an einer Prozessrohrleitung.'},
    facts: [
      {value: 'Das Problem', label: 'Ein stummer Sensor kann im Dashboard gesund aussehen.'},
      {value: 'Unser Ansatz', label: 'Jeden Messwert mit Anlage, Einheit und Alter zeigen.'},
      {value: 'Nächster Schritt', label: 'Ein geplanter Pilot mit deutschen Herstellern.'},
    ],
    compressor: {label: 'Kompressor 01 · Simulierte Daten', title: 'Was ist um 09:42 passiert?', choose: 'Simuliertes Signal wählen', unit: 'bar', noSamples: 'Keine Messwerte', scenarios: [
      {name: 'Signal verloren', value: '7,0', time: 'Letzter Messwert um 09:42', status: 'Keine Daten seit 09:42', note: 'Der letzte Wert lag bei 7,0 bar. Seit drei Minuten ist kein neuer Messwert eingegangen. Der aktuelle Druck ist unbekannt.'},
      {name: 'Druck fällt', value: '5,2', time: 'Aktualisiert um 09:45', status: 'Live', note: 'Es kommen weiter Messwerte an. Der gemessene Druck fiel in drei Minuten von 7,0 auf 5,2 bar. Der Verlauf allein verrät nicht, warum.'},
      {name: 'Druck stabil', value: '7,0', time: 'Aktualisiert um 09:45', status: 'Live', note: 'Der letzte Messwert liegt bei 7,0 bar. Er gleicht dem Beispiel mit Signalverlust, doch diesmal ist der Zeitstempel aktuell.'},
    ]},
    anatomy: {label: 'Illustrative Anzeige', title: 'Ein Messwert, vier Antworten', intro: 'Wählen Sie einen Teil der Anzeige, um zu sehen, was er dem Schichtteam sagt.', equipment: 'Kompressor 01', age: 'Letztes Signal 09:42 · vor 3 Min.', parts: [
      {name: 'Anlage', text: 'Welche Maschine ist das? Die Anzeige nennt die Anlage, damit das Team den richtigen Kompressor prüft.'},
      {name: 'Einheit', text: 'Der Wert behält seine Einheit. 7,0 bedeutet bar, nicht psi oder Prozent.'},
      {name: 'Signalalter', text: 'Wann kam der Messwert an? Ein alter Zeitstempel warnt, dass die Zahl nicht mehr stimmen muss.'},
      {name: 'Verlauf', text: 'Hat sich der Druck geändert, oder kommen keine Meldungen mehr? Der Verlauf zeigt den Unterschied.'},
    ]},
    flow: {label: 'Vom Alarm zur Antwort', title: 'Erst die Prüfung, dann die KI.', groups: ['Onesa Factory', 'Vorgeschlagener KI-Ablauf'], steps: [
      {title: 'Signal prüfen', text: 'Ist der Messwert aktuell?'},
      {title: 'Freigegebene Anleitungen durchsuchen', text: 'Für dieses Kompressormodell'},
      {title: 'Textstelle lesen', text: 'Mit ihrer Dokumentrevision'},
      {title: 'Mit der Halle vergleichen', text: 'Die Fachkraft entscheidet'},
    ], guard: 'Nur zur Unterstützung. Der Suchprototyp hat keine Befugnis, Anlagen zu steuern.'},
    pilot: {label: 'Pilottest', title: 'Zwei Signale, die gleich aussehen', scenarios: [
      {tag: 'Szenario A', title: 'Veraltetes Signal', text: 'Die Verbindung bricht ab. Der letzte Wert bleibt sichtbar.'},
      {tag: 'Szenario B', title: 'Echte Druckänderung', text: 'Messwerte kommen weiter an, während der Druck sinkt.'},
    ], questionsTitle: 'Was wir messen wollen', questions: ['Kann das Schichtteam beides unterscheiden?', 'Findet die Suche die richtige Dokumentrevision?'], cta: 'Über einen Pilot sprechen'},
  },
};

export const searchCopy: Record<StoryLocale, SearchCopy> = {
  en: {
    cover: {alt: 'Illustration: questions and passages placed by meaning, with “remote access” next to “Fernzugriff”', caption: 'Illustration: semantic search places a question near passages with a similar meaning, in either language.', query: 'remote access', passage: 'Fernzugriff', near: 'similar meaning', far: ['software licence', 'Kompressordruck']},
    facts: [
      {value: '45 / 48', label: 'ranked first with 256 dimensions'},
      {value: '47 / 48', label: 'ranked first with 1,024 dimensions'},
      {value: '12 / 48', label: 'ranked first with keyword search'},
    ],
    compare: {label: 'Illustrative example', title: 'Same question, two kinds of search', choose: 'Choose a search method', modes: ['Keyword search', 'Semantic search'], queryLabel: 'English question', query: 'How do I set up remote access?', passageLabel: 'German manual', passage: 'Fernzugriff einrichten: Öffnen Sie Einstellungen › Netzwerk und aktivieren Sie den Fernwartungszugang.', results: ['No shared words · passage missed', 'Matched by meaning'], explain: ['The question and the passage share no words, so a keyword search has nothing to match.', 'Both texts are turned into vectors. Their meanings sit close together, so the passage can rank highly.'], footnote: 'In our test, remote access was one of the hardest topics: two of the three misses at 256 dimensions were remote-access questions.'},
    setup: {label: 'The test', title: 'A small, deliberate test', tiles: [
      {value: '48', label: 'questions in German and English'},
      {value: '24', label: 'synthetic passages'},
      {value: 'Apple M3', label: 'run on local hardware'},
      {value: '10 Oct 2026', label: 'test date'},
    ], note: 'The set included cross-language questions and look-alike passages that could lead the search astray.'},
    benchmark: {label: 'Local benchmark · 48 synthetic questions', title: 'How often did the right passage rank first?', choose: 'Choose a retrieval method', firstSuffix: 'ranked first', key: 'Each square is one question. Filled squares are correct first results, grouped by outcome.', runs: [
      {name: 'Keywords', score: 12, text: 'The keyword baseline ranked the intended passage first for one question in four.'},
      {name: '256 dimensions', score: 45, text: 'The smaller semantic representation found 33 more first-place matches than the keyword baseline. Two of its three misses appeared in the next two results.'},
      {name: '1,024 dimensions', score: 47, text: 'The larger representation returned two additional first-place matches on the same 48 questions.'},
    ], misses: 'Misses at 256 dimensions: two remote-access questions and one on software licences.'},
    limits: {label: 'Reading the numbers', title: 'What the test shows, and what it does not', measures: 'It measures', measuresText: 'Whether the intended passage was retrieved, on a small synthetic set.', excludes: 'It does not measure', excludesText: 'The accuracy of a generated answer.', nextTitle: 'Before using real factory manuals, we would test', next: ['Several revisions of the same manual', 'Equipment identifiers', 'Access permissions'], source: 'Engineers should always see the source and be able to reject an obsolete instruction.'},
  },
  de: {
    cover: {alt: 'Illustration: Fragen und Textstellen nach Bedeutung angeordnet, „remote access“ neben „Fernzugriff“', caption: 'Illustration: Semantische Suche ordnet eine Frage nahe an Textstellen mit ähnlicher Bedeutung ein, in beiden Sprachen.', query: 'remote access', passage: 'Fernzugriff', near: 'ähnliche Bedeutung', far: ['software licence', 'Kompressordruck']},
    facts: [
      {value: '45 / 48', label: 'an erster Stelle mit 256 Dimensionen'},
      {value: '47 / 48', label: 'an erster Stelle mit 1.024 Dimensionen'},
      {value: '12 / 48', label: 'an erster Stelle mit Stichwortsuche'},
    ],
    compare: {label: 'Illustratives Beispiel', title: 'Dieselbe Frage, zwei Suchverfahren', choose: 'Suchverfahren wählen', modes: ['Stichwortsuche', 'Semantische Suche'], queryLabel: 'Englische Frage', query: 'How do I set up remote access?', passageLabel: 'Deutsches Handbuch', passage: 'Fernzugriff einrichten: Öffnen Sie Einstellungen › Netzwerk und aktivieren Sie den Fernwartungszugang.', results: ['Kein gemeinsames Wort · Textstelle verfehlt', 'Über die Bedeutung gefunden'], explain: ['Frage und Textstelle haben kein Wort gemeinsam. Die Stichwortsuche findet nichts, woran sie anknüpfen kann.', 'Beide Texte werden zu Vektoren. Ihre Bedeutungen liegen nah beieinander, deshalb kann die Textstelle weit oben stehen.'], footnote: 'In unserem Test gehörte Fernzugriff zu den schwierigsten Themen: Zwei der drei Fehlgriffe bei 256 Dimensionen betrafen Fragen zum Fernzugriff.'},
    setup: {label: 'Der Test', title: 'Ein kleiner, gezielter Test', tiles: [
      {value: '48', label: 'Fragen auf Deutsch und Englisch'},
      {value: '24', label: 'synthetische Textstellen'},
      {value: 'Apple M3', label: 'auf lokaler Hardware'},
      {value: '10.10.2026', label: 'Testdatum'},
    ], note: 'Dazu gehörten sprachübergreifende Fragen und ähnliche Textstellen, die die Suche in die Irre führen konnten.'},
    benchmark: {label: 'Lokaler Test · 48 synthetische Fragen', title: 'Wie oft stand die richtige Textstelle an erster Stelle?', choose: 'Suchverfahren wählen', firstSuffix: 'an erster Stelle', key: 'Jedes Quadrat ist eine Frage. Gefüllte Quadrate sind richtige erste Treffer, nach Ergebnis gruppiert.', runs: [
      {name: 'Stichwörter', score: 12, text: 'Die Stichwortsuche setzte die gesuchte Textstelle bei einer von vier Fragen an die erste Stelle.'},
      {name: '256 Dimensionen', score: 45, text: 'Die kleinere semantische Darstellung fand 33 Treffer mehr an erster Stelle als die Stichwortsuche. Zwei ihrer drei Fehlgriffe standen auf den nächsten beiden Plätzen.'},
      {name: '1.024 Dimensionen', score: 47, text: 'Die größere Darstellung brachte bei denselben 48 Fragen zwei weitere Treffer an erster Stelle.'},
    ], misses: 'Fehlgriffe bei 256 Dimensionen: zwei Fragen zum Fernzugriff und eine zu Softwarelizenzen.'},
    limits: {label: 'Die Zahlen einordnen', title: 'Was der Test zeigt und was nicht', measures: 'Er misst', measuresText: 'Ob die gesuchte Textstelle gefunden wurde, in einem kleinen synthetischen Datensatz.', excludes: 'Er misst nicht', excludesText: 'Die Genauigkeit einer generierten Antwort.', nextTitle: 'Vor dem Einsatz mit echten Fabrikhandbüchern würden wir testen', next: ['Mehrere Revisionen desselben Handbuchs', 'Anlagenkennungen', 'Zugriffsrechte'], source: 'Fachleute sollen immer die Quelle sehen und eine veraltete Anweisung zurückweisen können.'},
  },
};

export const inceptionCopy: Record<StoryLocale, InceptionCopy> = {
  en: {
    cover: {alt: 'Onesa UG and the NVIDIA Inception Program', caption: ''},
    facts: [
      {value: '10 Dec 2026', label: 'Accepted into NVIDIA Inception'},
      {value: 'AI + robotics', label: 'Our industrial research areas'},
      {value: 'Hardware + conditions', label: 'Published alongside every measured result'},
    ],
    lab: {label: 'Research plans', choose: 'Choose a research area', proposed: 'Proposed test', areas: [
      {name: 'Document search', title: 'Can a question in English find a German manual?', text: 'An engineer searches for “remote access”. The manual calls it “Fernzugriff”. We want to find the right passage and keep the revision number visible.', test: 'Compare the first three matches, response time and memory use.', href: '/en/news/semantic-search-industrial-knowledge', link: 'Explore the search results'},
      {name: 'Factory monitoring', title: 'Is a quiet sensor still connected?', text: 'A compressor panel can display an old pressure value after a connection fails. Pairing each reading with its age helps the shift team decide what to check first.', test: 'Replay a lost connection and a real pressure change with the same starting value.', href: '/en/news/smart-factories-in-germany', link: 'Explore the compressor example'},
      {name: 'Robotics', title: 'How quickly can an operator see a change?', text: 'A sensor update has to reach the operator before it can inform a decision. We want to measure that delay in simulation before testing on hardware.', test: 'Compare the time from a simulated update to the display under different computing loads.', href: '/en/products/onesa-ai-robot', link: 'Explore Onesa Robot'},
    ]},
    measures: {label: 'Where should search run?', title: 'Three measures for every configuration', items: [
      {icon: 'speed', title: 'Speed', text: 'How quickly a passage is retrieved.'},
      {icon: 'memory', title: 'Memory', text: 'How much memory the configuration needs.'},
      {icon: 'rank', title: 'Relevance', text: 'How often the right source appears near the top.'},
    ]},
    path: {label: 'Robotics', title: 'From simulation to published results', constraints: ['Power', 'Sensor-to-operator time'], imageAlt: 'Onesa Robot concept artwork: a white humanoid robot holding a glowing sphere', caption: 'Illustration: Onesa Robot concept artwork.', status: ['Done', 'Next', 'Planned'], steps: [
      {title: 'Accepted into Inception', text: '10 December 2026', state: 0},
      {title: 'Simulation', text: 'Investigate power and timing limits before hardware.', state: 1},
      {title: 'Hardware trials', text: 'Test the same questions on real equipment.', state: 2},
      {title: 'Published results', text: 'Reported with the hardware and test conditions.', state: 2},
    ]},
    membership: {label: 'What membership means', columns: [
      {title: 'What Inception provides', items: ['Access to resources for startups']},
      {title: 'What stays with Onesa', items: ['Validation of our products', 'Responsibility for our engineering decisions']},
    ]},
  },
  de: {
    cover: {alt: 'Onesa UG und das NVIDIA Inception Program', caption: ''},
    facts: [
      {value: '10.12.2026', label: 'Aufnahme in NVIDIA Inception'},
      {value: 'KI + Robotik', label: 'Unsere industriellen Forschungsfelder'},
      {value: 'Hardware + Bedingungen', label: 'Veröffentlicht mit jedem Messergebnis'},
    ],
    lab: {label: 'Forschungspläne', choose: 'Forschungsfeld wählen', proposed: 'Geplanter Test', areas: [
      {name: 'Dokumentensuche', title: 'Findet eine englische Frage ein deutsches Handbuch?', text: 'Eine Ingenieurin sucht nach „remote access“. Im Handbuch heißt es „Fernzugriff“. Wir wollen die richtige Textstelle finden und die Revisionsnummer sichtbar halten.', test: 'Die ersten drei Treffer, die Antwortzeit und den Speicherbedarf vergleichen.', href: '/de/news/semantic-search-industrial-knowledge', link: 'Zu den Suchergebnissen'},
      {name: 'Anlagenüberwachung', title: 'Ist ein stiller Sensor noch verbunden?', text: 'Eine Kompressoranzeige kann nach einem Verbindungsabbruch einen alten Druckwert zeigen. Wenn jeder Messwert sein Alter mitbringt, weiß das Schichtteam, was es zuerst prüfen sollte.', test: 'Einen Verbindungsabbruch und eine echte Druckänderung mit demselben Startwert nachspielen.', href: '/de/news/smart-factories-in-germany', link: 'Zum Kompressor-Beispiel'},
      {name: 'Robotik', title: 'Wie schnell sieht eine Bedienperson eine Änderung?', text: 'Eine Sensoraktualisierung muss die Bedienperson erreichen, bevor sie eine Entscheidung stützen kann. Diese Verzögerung wollen wir in der Simulation messen, bevor wir mit Hardware testen.', test: 'Die Zeit von einer simulierten Aktualisierung bis zur Anzeige unter verschiedenen Rechenlasten vergleichen.', href: '/de/products', link: 'Onesa Robot entdecken'},
    ]},
    measures: {label: 'Wo soll die Suche laufen?', title: 'Drei Messgrößen für jede Konfiguration', items: [
      {icon: 'speed', title: 'Geschwindigkeit', text: 'Wie schnell eine Textstelle gefunden wird.'},
      {icon: 'memory', title: 'Speicher', text: 'Wie viel Speicher die Konfiguration benötigt.'},
      {icon: 'rank', title: 'Relevanz', text: 'Wie oft die richtige Quelle unter den ersten Treffern steht.'},
    ]},
    path: {label: 'Robotik', title: 'Von der Simulation zu veröffentlichten Ergebnissen', constraints: ['Energiebedarf', 'Zeit vom Sensor bis zur Bedienperson'], imageAlt: 'Konzeptbild von Onesa Robot: ein weißer humanoider Roboter mit einer leuchtenden Kugel', caption: 'Illustration: Konzeptbild von Onesa Robot.', status: ['Erledigt', 'Als Nächstes', 'Geplant'], steps: [
      {title: 'Aufnahme in Inception', text: '10. Dezember 2026', state: 0},
      {title: 'Simulation', text: 'Grenzen bei Energie und Reaktionszeit vor dem Hardwaretest untersuchen.', state: 1},
      {title: 'Hardwaretests', text: 'Dieselben Fragen auf echter Hardware prüfen.', state: 2},
      {title: 'Veröffentlichte Ergebnisse', text: 'Mit der verwendeten Hardware und den Testbedingungen.', state: 2},
    ]},
    membership: {label: 'Was die Mitgliedschaft bedeutet', columns: [
      {title: 'Was Inception bietet', items: ['Zugang zu Angeboten für Start-ups']},
      {title: 'Was bei Onesa bleibt', items: ['Die Validierung unserer Produkte', 'Die Verantwortung für unsere technischen Entscheidungen']},
    ]},
  },
};

export const publicImageId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Only published media IDs and dedicated story covers belong in sharing cards. */
export function articlePreview(item: {
  slug: string; title: string; metadata: {imageId?: string; imageAlt?: string};
}, locale: StoryLocale, origin: string) {
  const {imageId, imageAlt} = item.metadata;
  let key: string, alt: string;
  if (imageId && publicImageId.test(imageId) && !(item.slug === inceptionSlug && imageId === inceptionImageId)) {
    key = imageId;
    alt = imageAlt?.trim() || item.title;
  } else if (item.slug === inceptionSlug && (!imageId || imageId === inceptionImageId)) {
    key = 'inception';
    alt = imageAlt?.trim() || inceptionCopy[locale].cover.alt;
  } else if (item.slug === factorySlug) {
    key = 'factory';
    alt = factoryCopy[locale].cover.alt;
  } else if (item.slug === 'onesa-web-summit-2026') {
    key = 'lisbon';
    alt = locale === 'de' ? 'Uferpromenade in Lissabon' : 'Lisbon waterfront';
  } else {
    return undefined;
  }
  const folder = publicImageId.test(key) ? 'articles' : 'covers';
  return {url: new URL(`/social/${folder}/${key}.jpg`, origin).href,
    alt, type: 'image/jpeg', width: 1200, height: 630};
}
