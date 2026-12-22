import type {Metadata} from 'next';
import {company} from '../config/company';
import {copy, type Locale} from '../config/copy';
import {companyOrigin, companyPageUrl, companyLanguages} from './site-origin.mjs';

export const socialImage = {
  url: 'https://onesa.eu/social/onesa-social-card.png',
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: 'Onesa — Engineering Intelligent Possibilities',
};


export function homepageMetadata(): Metadata {
  const title = 'Onesa | Engineering Intelligent Possibilities';
  const description = copy.en.intro;
  const origin = companyOrigin();
  const url = companyPageUrl(origin, 'en');
  return {
    // All homepage sharing URLs are absolute; avoid Next normalizing the root slash.
    metadataBase: null, title: {absolute: title}, description,
    alternates: {canonical: url, languages: companyLanguages(origin)},
    openGraph: {type: 'website', siteName: 'Onesa', title, description, url,
      locale: 'en_US', alternateLocale: ['de_DE'],
      images: [{...socialImage, secureUrl: socialImage.url}]},
    twitter: {card: 'summary_large_image', title, description, images: [socialImage]},
  };
}

export const portalSocialImage = {
  url: '/social/onesa-banner.png',
  width: 1536,
  height: 1024,
  type: 'image/png',
  alt: 'ONESA wordmark',
};

export function companyMetadata({locale, path = '', title, description, translated = true, article = false, preview}: {
  locale: Locale;
  path?: string;
  title?: string;
  description?: string;
  translated?: boolean;
  article?: boolean;
  preview?: typeof socialImage;
}): Metadata {
  if (locale === 'en' && !path && !title && !description) return homepageMetadata();
  const origin = companyOrigin();
  const url = companyPageUrl(origin, locale, path);
  const resolvedTitle = title ? `${title} | Onesa UG` : `Onesa UG — ${copy[locale].footer}`;
  const image = article && preview ? preview : socialImage;
  const resolvedDescription = description || copy[locale].intro;
  return {
    metadataBase: null,
    title: {absolute: resolvedTitle},
    description: resolvedDescription,
    alternates: {
      canonical: url,
      ...(translated ? {languages: companyLanguages(origin, path)} : {}),
    },
    openGraph: {
      type: article ? 'article' : 'website',
      siteName: 'Onesa UG',
      title: resolvedTitle,
      description: resolvedDescription,
      url,
      locale: locale === 'de' ? 'de_DE' : 'en_US',
      ...(translated ? {alternateLocale: [locale === 'de' ? 'en_US' : 'de_DE']} : {}),
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title: resolvedTitle,
      description: resolvedDescription,
      images: [image],
    },
  };
}

export function sectionTitle(locale: Locale, section: string): string {
  if (section === 'products') {
    return locale === 'en'
      ? 'Products for AI, Robotics and Mobile Connectivity'
      : 'Produkte für KI, Robotik und mobile Vernetzung';
  }
  if (locale === 'en' && section === 'about') return 'About Our Software, AI and Robotics Team';
  if (locale === 'en' && section === 'contact') return 'Contact Our Software and AI Team in Heidelberg';
  const topics:Record<string,[string,string]>={
    news:['Industrial AI, Robotics and Company News','Aktuelles zu Industrie-KI, Robotik und Onesa'],
    technology:['Industrial Software, AI and Robotics Technology','Technologie für Industriesoftware, KI und Robotik'],
    research:['Applied Research in AI and Robotics','Angewandte Forschung zu KI und Robotik'],
    partnerships:['Industrial Technology Partnerships','Partnerschaften für Industrie und Technologie'],
    industries:['Industries and Software Applications','Branchen und Anwendungen für Software'],
    careers:['Careers in Software, AI and Robotics','Karriere in Software, KI und Robotik'],
    about:['About Onesa','Unser Team für Software und KI in Heidelberg'],
    contact:['Contact Onesa','Kontakt zum Onesa-Team in Heidelberg'],
  };
  if(Object.hasOwn(topics,section))return topics[section][locale==='en'?0:1];
  const legal: Record<string, string> = {
    impressum: locale === 'en' ? 'Legal Notice' : 'Impressum',
    privacy: locale === 'en' ? 'Privacy information' : 'Datenschutzhinweise',
    cookies: 'Cookies',
    accessibility: locale === 'en' ? 'Accessibility' : 'Barrierefreiheit',
    search: locale === 'en' ? 'Search' : 'Suche',
  };
  return copy[locale].nav[section as keyof typeof copy.en.nav] || legal[section] || section;
}

export function sectionDescription(locale: Locale, section: string): string {
  const t = copy[locale];
  const descriptions: Record<string, string> = {
    impressum: `${company.legalName}, ${company.address}. ${company.registerCourt}, ${company.registerNumber}.`,
    about: t.missionText,
    products: t.productText,
    technology: locale === 'en'
      ? 'How Onesa connects AI models, company knowledge and dependable software, from the first idea to the infrastructure behind it.'
      : 'Wie Onesa KI-Modelle, Unternehmenswissen und verlässliche Software verbindet, von der ersten Idee bis zur Infrastruktur dahinter.',
    industries: locale === 'en'
      ? 'Where Onesa UG’s technology can make a difference: enterprise, industry, manufacturing, travel, e-commerce and financial technology.'
      : 'Wo die Technologie von Onesa UG etwas bewegen kann: Unternehmen, Industrie, Produktion, Reisen, E-Commerce und Finanztechnologie.',
    research: locale === 'en' ? 'Explore how Onesa tests industrial AI, multilingual document retrieval and robotics prototypes, with practical examples from our engineering work.' : 'Wie Onesa industrielle KI, mehrsprachige Dokumentensuche und Robotik-Prototypen erprobt, mit praktischen Beispielen aus unserer Entwicklung.',
    partnerships: locale === 'en' ? 'Great work is rarely done alone. Partner with Onesa UG on software, AI and digital platforms.' : 'Großes gelingt selten allein. Werden Sie Partner von Onesa UG für Software, KI und digitale Plattformen.',
    careers: locale === 'en' ? 'Explore opportunities at Onesa UG in Heidelberg and learn how to apply to work on industrial software, artificial intelligence and robotics.' : 'Stellenangebote bei Onesa UG in Heidelberg und Hinweise zur Bewerbung für die Arbeit an Industriesoftware, künstlicher Intelligenz und Robotik.',
    news: locale === 'en' ? 'Read engineering notes from Heidelberg on factory monitoring, German-English document search and Onesa’s participation in NVIDIA Inception.' : 'Neuigkeiten aus Heidelberg über die Entwicklung von Smart Factory, die deutsch-englische Dokumentensuche und Onesa bei NVIDIA Inception.',
    contact: locale === 'en' ? 'Contact Onesa UG in Heidelberg about a software project, AI integration or partnership. Tell our team what you need and what you want to achieve.' : 'Kontaktieren Sie Onesa UG in Heidelberg zu Softwareentwicklung, industrieller KI und Robotik. Beschreiben Sie Ihr Projekt oder Ihre Idee für eine Zusammenarbeit.',
    privacy: locale === 'en' ? 'What personal data Onesa UG processes on this website, who can see it and how to make a privacy request.' : 'Welche personenbezogenen Daten Onesa UG auf dieser Website verarbeitet, wer sie sehen kann und wie Sie Ihre Rechte ausüben.',
    cookies: locale === 'en' ? 'Which cookies this website uses and what they do.' : 'Welche Cookies diese Website verwendet und wofür.',
    accessibility: locale === 'en' ? 'How we make this website usable for everyone, and how to report a barrier.' : 'Wie wir diese Website für alle nutzbar machen und wie Sie eine Barriere melden.',
    search: locale === 'en' ? 'Find products, news, research and open positions on this website.' : 'Finden Sie Produkte, Neuigkeiten, Forschung und offene Stellen auf dieser Website.',
  };
  return descriptions[section] || `${sectionTitle(locale, section)} — Onesa UG. ${t.footer}`;
}
