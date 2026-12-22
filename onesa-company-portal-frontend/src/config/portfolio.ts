import type {EditorialSubject} from '@/components/editorial-image';
import type {Locale} from './copy';
import applications from './onesa-applications.json' with {type: 'json'};
import {mobileApps} from './mobile-apps';

type Text = Record<Locale, string>;

/** Products with their own websites. Summaries follow each product's published description. */
export const industryProducts: readonly {id: string; name: string; href: string; image: EditorialSubject; field: Text; summary: Text}[] = [
  {
    id: 'factory', name: 'Onesa Factory', href: 'https://factory.onesa.eu/', image: 'industrial',
    field: {en: 'Industrial operations', de: 'Industrieller Betrieb'},
    summary: {
      en: 'Monitor factory equipment, review sensor readings and trace alarms to individual machines.',
      de: 'Anlagen überwachen, Sensorwerte prüfen und Alarme bis zur einzelnen Maschine zurückverfolgen.',
    },
  },
  {
    id: 'logistics', name: 'Onesa Logistics', href: 'https://logistics.onesa.eu/', image: 'commerce',
    field: {en: 'Shipment operations', de: 'Sendungen & Lieferung'},
    summary: {
      en: 'Track shipments from dispatch to delivery, investigate exceptions and follow order updates in one workspace.',
      de: 'Sendungen vom Versand bis zur Zustellung verfolgen, Abweichungen klären und Aufträge in einem Arbeitsbereich im Blick behalten.',
    },
  },
  {
    id: 'farmer', name: 'Onesa Farmer', href: 'https://farmer.onesa.eu/', image: 'farming',
    field: {en: 'Agriculture', de: 'Landwirtschaft'},
    summary: {
      en: 'Plan crop and livestock work, keep field records offline and bring farm equipment into view.',
      de: 'Ackerbau und Tierhaltung planen, Feldaufzeichnungen offline führen und Landtechnik im Blick behalten.',
    },
  },
];

/** The at-a-glance directory at the top of the Products page. */
export const productDirectory: readonly {id: string; name: string; target: string; field: Text}[] = [
  {id: 'ai', name: 'Onesa AI Platform', target: '#product-ai', field: {en: 'Chat, knowledge and agents', de: 'Chat, Wissen und Agenten'}},
  {id: 'industrial', name: 'Industrial AI', target: '#industrial-ai', field: {en: 'Fault investigation demo', de: 'Demo zur Störungsanalyse'}},
  {id: 'robot', name: 'Onesa Robot', target: '#product-robot', field: {en: 'Robotics simulation', de: 'Robotiksimulation'}},
  {id: 'drone', name: 'Onesa Drone', target: '#product-drone', field: {en: 'Delivery simulation', de: 'Liefersimulation'}},
  ...industryProducts.map(({id, name, field}) => ({id, name, target: `#product-${id}`, field})),
  {id: 'mobile', name: 'Onesa Mobile', target: '#mobile-apps', field: {en: 'Mobile apps and connectivity', de: 'Mobile Apps und Vernetzung'}},
];

/** The product's own site, for the published product page with this slug. */
export function productWebsite(slug: string): {href: string; label: Text} | null {
  const applicationId = {'onesa-ai-platform': 'ai', 'onesa-ai-robot': 'robot'}[slug];
  const application = applications.applications.find(item => item.id === applicationId);
  if (application) return {href: application.href, label: {en: 'Open product', de: 'Produkt öffnen'}};
  const name = slug.replace(/-/g, ' ');
  const site = industryProducts.find(item => item.name.toLowerCase() === name)?.href
    ?? mobileApps.find(item => item.name.toLowerCase() === name)?.website;
  return site ? {href: site, label: {en: 'Visit website', de: 'Website öffnen'}} : null;
}
