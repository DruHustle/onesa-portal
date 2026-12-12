type IosDownload = {channel: 'App Store' | 'TestFlight'; url: `https://${string}`};
type AndroidDownload = {channel: 'Google Play' | 'APK'; url: `https://${string}`};

export type MobileApp = {
  // Both stores use this name. Keep a different web product name in the registry.
  name: string;
  productName?: string;
  website?: string;
  parent?: string;
  ios?: IosDownload;
  android?: AndroidDownload;
};

// Add a platform destination after verifying the published listing, public
// TestFlight invite, or the versioned APK signed with the product's release key.
// List every product even before native store submission. A missing verified
// store destination must remain a non-clickable "Not yet available" badge.
export const mobileApps: readonly MobileApp[] = [
  {name: 'Onesa AI Platform', website: 'https://platform.onesa.eu/'},
  {name: 'Onesa Robot', website: 'https://robot.onesa.eu/'},
  {name: 'Onesa Drone', website: 'https://drone.onesa.eu/'},
  {name: 'Onesa Farmer', website: 'https://farmer.onesa.eu/'},
  {name: 'Onesa Logistics', website: 'https://logistics.onesa.eu/'},
  {name: 'Onesa Factory', website: 'https://factory.onesa.eu/'},
  {name: 'Onesa Mobile', website: 'https://mobile.onesa.eu/'},
  {name: 'Onesa PasoFi', productName: 'PasoFi', parent: 'Onesa Mobile', website: 'https://pasofi.mobile.onesa.eu/'},
];
