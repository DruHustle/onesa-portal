import type {Locale} from '../config/copy';

const descriptions = {
  en: 'Explore Onesa products for factory monitoring, logistics, robotics and mobile connectivity. See how AI helps teams search technical documents.',
  de: 'Entdecken Sie Onesa-Produkte für Fabriküberwachung, Logistik, Robotik und mobile Vernetzung. So hilft KI bei der Suche in technischen Dokumenten.',
};

export function productDescription(locale: Locale, custom?: string | null): string {
  const text = custom?.trim();
  return text && text.length >= 100 && text.length <= 160 ? text : descriptions[locale];
}
