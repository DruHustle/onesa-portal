export const tabRoles = {
  Infrastructure: ["owner", "administrator"],
  Dashboard: ["owner", "administrator", "editor", "business", "hr", "viewer"],
  "Governance & Compliance": ["owner", "administrator"],
  "Background Processing": ["owner", "administrator"],
  Content: ["owner", "administrator", "editor"],
  Enquiries: ["owner", "administrator", "business"],
  Applications: ["owner", "administrator", "hr"],
  Documents: ["owner", "administrator", "business", "hr"],
  Templates: ["owner", "administrator", "business"],
  Users: ["owner", "administrator"],
  Audit: ["owner", "administrator"],
  Facts: ["owner", "administrator"],
  Settings: ["owner", "administrator"],
  Security: ["owner", "administrator", "editor", "business", "hr", "viewer"],
} as const;
export type Tab = keyof typeof tabRoles;
/** Five work areas. "My security" is the signed-in person's own account, shown in the header. */
export const taskGroups = [
  { label: "Overview", tabs: ["Dashboard"] },
  { label: "Content", tabs: ["Content", "Documents", "Templates"] },
  { label: "People and requests", tabs: ["Enquiries", "Applications", "Users"] },
  { label: "Governance", tabs: ["Governance & Compliance", "Facts", "Audit"] },
  { label: "System", tabs: ["Background Processing", "Infrastructure", "Settings"] },
] satisfies { label: string; tabs: Tab[] }[];
export const accountTab = "Security" satisfies Tab;
export const canOpen = (role: string, tab: Tab) =>
  (tabRoles[tab] as readonly string[]).includes(role);
/**
 * Navigation groups for a role. With Identity-managed administration the
 * Portal user directory is not a Portal task: it becomes a link out to Identity.
 */
export function visibleGroups(role: string, identityAdminRequired: boolean) {
  return taskGroups
    .map((group) => ({
      label: group.label,
      tabs: group.tabs.filter(
        (tab) => canOpen(role, tab) && !(identityAdminRequired && tab === "Users"),
      ) as Tab[],
    }))
    .filter((group) => group.tabs.length > 0);
}
export function groupLabel(tab: Tab) {
  return tab === accountTab
    ? "Your account"
    : (taskGroups.find((group) => (group.tabs as readonly Tab[]).includes(tab))?.label ?? "");
}
/** One-line purpose under the section title; sections with their own introduction have none. */
export const tabSummary: Partial<Record<Tab, string>> = {
  Dashboard: "What needs attention now. Select a queue to open it with the matching filter.",
  Content: "Draft, review and publish website pages, articles and vacancies.",
  Documents: "Uploads stay in quarantine until a clean scan and an approval.",
  Templates: "Texts for private PDF documents, such as letters and agreements.",
  Enquiries: "Reply to contact requests, assign staff and plan follow-ups.",
  Applications: "Review candidates, their CVs and each application's deletion date.",
  Users: "Portal roles, sign-in protection and access requests.",
  Audit: "Recorded actions with their actor, record and request reference.",
  Facts: "Legal company details used on the website, with their verification source.",
  Settings: "Website legal reviews, retention periods and the business data export.",
  Security: "Your own sign-in, authenticator and sessions.",
};
export const dashboardGroups = [
  { label: "Needs attention", keys: ["enquiries", "partnerships", "applications", "documents", "pendingJobs"] },
  { label: "Website", keys: ["drafts", "published"] },
] as const;
export const dashboardDestinations: Record<string, [Tab, Partial<QueueState>]> = {
  enquiries: ["Enquiries", { status: "new" }],
  partnerships: ["Enquiries", { category: "partnership" }],
  applications: ["Applications", { status: "new" }],
  documents: ["Documents", { status: "pending" }],
  drafts: ["Content", { status: "draft" }],
  published: ["Content", { status: "published" }],
  pendingJobs: ["Background Processing", {}],
};
export type Tone = "neutral" | "info" | "success" | "warning" | "error";
const tones: Record<string, Tone> = {
  new: "info", pending: "warning", pending_review: "warning", needs_changes: "warning", quarantine: "warning",
  draft: "neutral", review: "info", interview: "info", active: "info", missing: "warning", supplied: "info",
  approved: "success", published: "success", clean: "success", hired: "success", verified: "success",
  closed: "neutral", archived: "neutral", rejected: "error", infected: "error",
};
export const statusTone = (status: string): Tone => tones[status] ?? "neutral";
export const humanize = (value: string) =>
  labels[value] || value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
/** Events are stored in UTC; staff see them in their own browser time zone. */
export function formatTimestamp(value: string | null | undefined, locale?: string, timeZone?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(date);
}
export const tabLabel: Record<Tab, string> = {
  Infrastructure: "Infrastructure",
  Dashboard: "Queues and exceptions",
  Content: "Content and publication",
  Enquiries: "Enquiries and follow-ups",
  Applications: "Applications and CVs",
  Documents: "Media and documents",
  Templates: "Templates",
  Users: "Staff and access",
  Audit: "Audit history",
  Facts: "Company particulars",
  Settings: "Advanced settings",
  Security: "My security",
  "Governance & Compliance": "Privacy governance",
  "Background Processing": "Operations",
};
export const applicationTransitions = {
  new: ["new", "review", "rejected"],
  review: ["review", "interview", "rejected"],
  interview: ["interview", "hired", "rejected"],
  rejected: ["rejected", "review"],
  hired: ["hired"],
} as const;
export const labels: Record<string, string> = {
  owner: "Owner",
  administrator: "Administrator",
  editor: "Editor",
  business: "Business staff",
  hr: "Recruitment staff",
  viewer: "Read-only staff",
  draft: "Draft",
  archived: "Archived",
  pending: "Awaiting approval",
  approved: "Approved",
  quarantine: "Awaiting security scan",
  clean: "Clean security scan",
  new: "New",
  active: "In progress",
  closed: "Closed",
  review: "In review",
  interview: "Interview",
  rejected: "Rejected",
  hired: "Hired",
  pending_review: "Awaiting review",
  needs_changes: "Changes requested",
  enquiries: "New enquiries",
  partnerships: "Open partnerships",
  applications: "New applications",
  documents: "Documents awaiting approval",
  drafts: "Working drafts",
  published: "Published editions",
  pendingJobs: "Pending background jobs",
  impressumApproved: "Company notice reviewed",
  privacyApproved: "Privacy notice reviewed",
  recruitmentApproved: "Recruitment processing reviewed",
  providersReviewed: "Service providers reviewed",
  en: "English",
  de: "German",
};
export type QueueState = {
  page: number;
  search: string;
  draftSearch: string;
  status?: string;
  category?: string;
};
export const emptyQueue = (): QueueState => ({
  page: 1,
  search: "",
  draftSearch: "",
});
export function sectionFromUrl(url: URL): Tab {
  const section = url.searchParams.get("section");
  return section && Object.hasOwn(tabRoles, section)
    ? (section as Tab)
    : url.hash.startsWith("#privacy")
      ? "Governance & Compliance"
      : "Dashboard";
}
