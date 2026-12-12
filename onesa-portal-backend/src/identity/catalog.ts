import type { IdentityConfig } from "./config.js";

// Recognition is not commissioning: only the existing fixed-client registry may
// connect an application. Catalog entries never grant access or accept callbacks.
export const catalogProducts = [
  "ai",
  "drone",
  "robot",
  "farmer",
  "logistics",
  "factory",
  "pasofi",
  "mobile",
  "portal",
  "engineering",
] as const;
const names: Record<(typeof catalogProducts)[number], string> = {
  ai: "Onesa AI Platform",
  drone: "Onesa Drone",
  robot: "Onesa Robot",
  farmer: "Onesa Farmer",
  logistics: "Onesa Logistics",
  factory: "Onesa Factory",
  pasofi: "PasoFi",
  mobile: "Onesa Mobile",
  portal: "Company Portal",
  engineering: "Internal Documents",
};
export function identityCatalog(config: IdentityConfig | null) {
  return catalogProducts.map((product) => ({
    product,
    name: names[product],
    connected: Boolean(
      config?.clients.some((client) => client.product === product),
    ),
  }));
}
