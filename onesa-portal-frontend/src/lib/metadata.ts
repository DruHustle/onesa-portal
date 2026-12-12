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

export function companyMetadata({locale, path = '', title, description, translated = true, article = false}: {
  locale: Locale;
  path?: string;
  title?: string;
  description?: string;
  translated?: boolean;
  article?: boolean;
}): Metadata {
  if (locale === 'en' && !path && !title && !description) return homepageMetadata();
  const origin = companyOrigin();
  const url = companyPageUrl(origin, locale, path);
  const resolvedTitle = title ? `${title} | Onesa UG` : `Onesa UG — ${copy[locale].footer}`;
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
      images: [socialImage],
    },
    twitter: {
      card: 'summary_large_image',
      title: resolvedTitle,
      description: resolvedDescription,
      images: [socialImage],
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
    technology: t.capText,
    industries: locale === 'en'
      ? 'Where Onesa UG’s technology can make a difference: enterprise, industry, manufacturing, travel, e-commerce and financial technology.'
      : 'Wo die Technologie von Onesa UG etwas bewegen kann: Unternehmen, Industrie, Produktion, Reisen, E-Commerce und Finanztechnologie.',
    research: locale === 'en' ? 'Curiosity, put to work: research and innovation at Onesa UG.' : 'Neugier mit Wirkung: Forschung und Innovation bei Onesa UG.',
    partnerships: locale === 'en' ? 'Great work is rarely done alone. Partner with Onesa UG on software, AI and digital platforms.' : 'Großes gelingt selten allein. Werden Sie Partner von Onesa UG für Software, KI und digitale Plattformen.',
    careers: locale === 'en' ? 'Help shape what comes next. Explore careers at Onesa UG.' : 'Gestalten Sie mit, was als Nächstes kommt: Karriere bei Onesa UG.',
    news: locale === 'en' ? 'Ideas in motion: news and insights from Onesa UG.' : 'Ideen in Bewegung: Neuigkeiten und Einblicke von Onesa UG.',
    contact: locale === 'en' ? 'Contact Onesa UG in Heidelberg about a software project, AI integration or partnership. Tell our team what you need and what you want to achieve.' : 'Eine Herausforderung im Kopf? Sprechen Sie mit Onesa UG über Software, KI und digitale Plattformen.',
  };
  return descriptions[section] || `${sectionTitle(locale, section)} — Onesa UG. ${t.footer}`;
}
