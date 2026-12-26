import type {ReactNode} from 'react';
import {company} from '@/config/company';
import type {Locale} from '@/config/copy';
import {CompanyDetails} from './company-details';
import {ResponsiveLink as Link} from './responsive-link';

function Mail({address}: {address: string}) {
  return <a href={`mailto:${address}`}>{address}</a>;
}

/** Shown until a managed privacy page is published. It describes current processing
 * only; the open legal particulars stay named as open instead of being invented. */
export function PrivacySummary({locale}: {locale: Locale}) {
  if (locale === 'de') return <section className="prose">
    <h2>Welche Daten wir verarbeiten</h2>
    <h3>Anfragen</h3>
    <p>Wenn Sie das Kontaktformular nutzen, speichern wir Ihren Namen, Ihre E-Mail-Adresse, Ihre Organisation (sofern angegeben), das gewählte Thema und Ihre Nachricht, um Ihre Anfrage zu bearbeiten.</p>
    <h3>Bewerbungen</h3>
    <p>Bei einer Bewerbung speichern wir zusätzlich die ausgewählte Stelle und Ihren Lebenslauf als PDF. Die Datei wird nicht öffentlich abgelegt und vor der Ansicht auf Schadsoftware geprüft.</p>
    <h3>Onesa AI</h3>
    <p>Was Sie an Onesa AI schreiben und was es antwortet, verarbeitet Cloudflare, wo das KI-Modell in unserem Auftrag läuft (Cloudflare Workers AI). Wenn Sie ohne Konto chatten, speichern wir das Gespräch nicht: Es bleibt in Ihrem Browser-Tab oder in der App, bis Sie sie schließen. Um das kostenlose Kontingent gerecht zu verteilen, zählen wir Ihre Fragen etwa einen Tag lang unter einem Code, der aus Ihrer Netzwerkadresse abgeleitet ist, nicht unter der Adresse selbst. Wenn Sie angemeldet sind, speichern wir Ihre Gespräche und Dokumente in Ihrem Konto, bis Sie sie löschen. Bitte geben Sie keine sensiblen personenbezogenen Daten ein.</p>
    <h3>Zugriff</h3>
    <p>Anfragen und Bewerbungen können nur berechtigte Mitarbeitende einsehen. Diese Website zeigt keine Werbung. Cloudflare liefert sie aus und misst dabei Seitenaufrufe und Ladezeiten, ohne Cookies zu setzen (Cloudflare Web Analytics). Einzelheiten zu Cookies finden Sie unter <Link href="/de/cookies">Cookies</Link>.</p>
    <h2>Ihre Anliegen</h2>
    <p>Auskunft, Berichtigung oder Löschung Ihrer Daten können Sie unter <Mail address={company.privacyEmail}/> verlangen. Dort beantworten wir auch Fragen zu Rechtsgrundlagen, Empfängern und Speicherdauer; diese Angaben werden hier noch ergänzt.</p>
  </section>;
  return <section className="prose">
    <h2>What we process</h2>
    <h3>Enquiries</h3>
    <p>When you use the contact form, we store your name, email address, organization (if you provide one), chosen topic and message so that we can handle your enquiry.</p>
    <h3>Applications</h3>
    <p>When you apply for a position, we also store the vacancy you selected and your CV as a PDF. The file is kept in private storage and checked for malware before anyone opens it.</p>
    <h3>Onesa AI</h3>
    <p>What you write to Onesa AI, and its answers, are processed by Cloudflare, which runs the AI model for us (Cloudflare Workers AI). If you chat without an account, we do not store the conversation: it stays in your browser tab, or in the app until you close it. To share the free allowance fairly, we count your questions for about a day under a code derived from your network address, not under the address itself. If you are signed in, we store your conversations and documents in your account until you delete them. Please do not enter sensitive personal data.</p>
    <h3>Access</h3>
    <p>Only authorized staff can view enquiries and applications. This website shows no advertising. Cloudflare delivers it and measures page views and loading times without setting cookies (Cloudflare Web Analytics). For details about cookies, see <Link href="/en/cookies">Cookies</Link>.</p>
    <h2>Your requests</h2>
    <p>To request access to your data, or its correction or deletion, write to <Mail address={company.privacyEmail}/>. You can also ask us there about legal bases, recipients and retention periods; we are still adding those details to this page.</p>
  </section>;
}

export function PrivacyController({locale}: {locale: Locale}) {
  return <section className="prose">
    <h2>{locale === 'de' ? 'Verantwortlicher und Datenschutzkontakt' : 'Controller and privacy contact'}</h2>
    <CompanyDetails locale={locale}/>
    <p>{locale === 'de' ? 'Datenschutzanfragen: ' : 'Privacy enquiries: '}<Mail address={company.privacyEmail}/></p>
  </section>;
}

function Document({children}: {children: ReactNode}) {
  return <section className="prose">{children}</section>;
}

export function CookieInformation({locale}: {locale: Locale}) {
  if (locale === 'de') return <Document>
    <h2>Auf den öffentlichen Seiten</h2>
    <p>Zum Lesen dieser Website sind keine Cookies nötig. Wir setzen keine Werbe-, Analyse- oder Tracking-Cookies.</p>
    <h2>Wenn Sie sich anmelden</h2>
    <p>Für Onesa Konten und interne Bereiche setzen wir ausschließlich notwendige Cookies. Sie halten Ihre Sitzung aufrecht, sichern die Anmeldung und die Zwei-Faktor-Prüfung ab und merken sich auf Wunsch, dass Sie angemeldet bleiben möchten. Ihre Sprachauswahl im Konto wird lokal in Ihrem Browser gespeichert.</p>
    <p>Cookies können Sie jederzeit in Ihrem Browser löschen. Danach müssen Sie sich erneut anmelden.</p>
  </Document>;
  return <Document>
    <h2>On the public pages</h2>
    <p>You can read this website without any cookies. We set no advertising, analytics or tracking cookies.</p>
    <h2>When you sign in</h2>
    <p>Onesa accounts and internal areas use essential cookies only. They keep your session open, protect sign-in and two-factor checks, and remember if you asked to stay signed in. Your language choice in the account area is stored locally in your browser.</p>
    <p>You can delete cookies in your browser at any time. You will then need to sign in again.</p>
  </Document>;
}

export function AccessibilityInformation({locale}: {locale: Locale}) {
  if (locale === 'de') return <Document>
    <h2>Unser Anspruch</h2>
    <p>Diese Website soll für alle gut nutzbar sein. Wir orientieren uns an den Web Content Accessibility Guidelines (WCAG) 2.2, Stufe AA.</p>
    <ul>
      <li>Alle Funktionen sind mit der Tastatur erreichbar, der Fokus bleibt sichtbar.</li>
      <li>Texte und Bedienelemente haben ausreichenden Kontrast, im hellen wie im dunklen Erscheinungsbild.</li>
      <li>Formularfelder sind beschriftet, Fehlermeldungen werden angesagt.</li>
      <li>Layouts passen sich kleinen Bildschirmen und vergrößertem Text an.</li>
      <li>Animationen richten sich nach der Systemeinstellung für reduzierte Bewegung.</li>
    </ul>
    <p>Wir prüfen diese Punkte mit automatisierten Tests. Eine unabhängige Prüfung hat noch nicht stattgefunden.</p>
    <h2>Barriere melden</h2>
    <p>Etwas funktioniert nicht wie erwartet? Schreiben Sie an <Mail address={company.email}/> oder nutzen Sie das <Link href="/de/contact">Kontaktformular</Link>. Nennen Sie bitte die Seite und beschreiben Sie das Problem.</p>
  </Document>;
  return <Document>
    <h2>What we aim for</h2>
    <p>Everyone should be able to use this website comfortably. We work towards the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA.</p>
    <ul>
      <li>Every function can be reached with a keyboard, and focus stays visible.</li>
      <li>Text and controls have sufficient contrast in light and dark appearance.</li>
      <li>Form fields are labelled, and errors are announced.</li>
      <li>Layouts adapt to small screens and enlarged text.</li>
      <li>Animation follows your system’s reduced-motion setting.</li>
    </ul>
    <p>We check these points with automated tests. An independent audit has not taken place yet.</p>
    <h2>Report a barrier</h2>
    <p>Is something not working as you expect? Write to <Mail address={company.email}/> or use the <Link href="/en/contact">contact form</Link>. Please name the page and describe the problem.</p>
  </Document>;
}
