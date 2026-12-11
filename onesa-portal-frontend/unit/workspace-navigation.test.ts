import assert from "node:assert/strict";
import test from "node:test";
import {
  accountTab, canOpen, dashboardDestinations, dashboardGroups, formatTimestamp, groupLabel, humanize,
  sectionFromUrl, statusTone, tabLabel, tabRoles, taskGroups, visibleGroups, type Tab,
} from "../src/features/admin/workspace-navigation.ts";

const roles = ["owner", "administrator", "editor", "business", "hr", "viewer"];
const tabs = Object.keys(tabRoles) as Tab[];
const shown = (role: string, managed = false) =>
  Object.fromEntries(visibleGroups(role, managed).map((group) => [group.label, group.tabs]));

test("every section belongs to exactly one work area, except the signed-in person's own security", () => {
  const grouped = taskGroups.flatMap((group) => group.tabs as readonly Tab[]);
  assert.equal(new Set(grouped).size, grouped.length);
  assert.deepEqual([...grouped, accountTab].sort(), [...tabs].sort());
  assert.deepEqual(taskGroups.map((group) => group.label), ["Overview", "Content", "People and requests", "Governance", "System"]);
  for (const tab of tabs) assert.ok(groupLabel(tab), tab);
  assert.equal(groupLabel("Security"), "Your account");
  assert.equal(groupLabel("Audit"), "Governance");
});

test("navigation shows only sections the role may open and never an empty area", () => {
  for (const role of roles)
    for (const managed of [false, true])
      for (const group of visibleGroups(role, managed)) {
        assert.ok(group.tabs.length > 0, `${role} ${group.label}`);
        for (const tab of group.tabs) assert.ok(canOpen(role, tab), `${role} ${tab}`);
      }
  assert.deepEqual(shown("business"), { Overview: ["Dashboard"], Content: ["Documents", "Templates"], "People and requests": ["Enquiries"] });
  assert.deepEqual(shown("hr"), { Overview: ["Dashboard"], Content: ["Documents"], "People and requests": ["Applications"] });
  assert.deepEqual(shown("editor"), { Overview: ["Dashboard"], Content: ["Content"] });
  assert.deepEqual(shown("viewer"), { Overview: ["Dashboard"] });
  assert.deepEqual(shown("administrator"), {
    Overview: ["Dashboard"], Content: ["Content", "Documents", "Templates"], "People and requests": ["Enquiries", "Applications", "Users"],
    Governance: ["Governance & Compliance", "Facts", "Audit"], System: ["Background Processing", "Infrastructure", "Settings"],
  });
  assert.deepEqual(visibleGroups("unknown-role", false), []);
});

test("Identity-managed administration turns the Portal user directory into a link out, not a section", () => {
  for (const role of ["owner", "administrator"]) {
    assert.deepEqual(shown(role, true)["People and requests"], ["Enquiries", "Applications"]);
    assert.ok(canOpen(role, "Users"));
  }
  assert.equal(shown("viewer", true)["People and requests"], undefined);
});

test("section, page and filter URLs keep their existing meaning", () => {
  const at = (path: string) => sectionFromUrl(new URL(path, "https://portal.example.test"));
  assert.equal(at("/admin?section=Audit&page=2&search=x"), "Audit");
  assert.equal(at("/admin?section=Governance+%26+Compliance"), "Governance & Compliance");
  assert.equal(at("/admin?section=constructor"), "Dashboard");
  assert.equal(at("/admin?section=Unknown"), "Dashboard");
  assert.equal(at("/admin#privacy/requests"), "Governance & Compliance");
  assert.equal(at("/admin"), "Dashboard");
  assert.equal(tabLabel.Dashboard, "Queues and exceptions");
});

test("overview rows open an existing queue with its filter", () => {
  const keys = dashboardGroups.flatMap((group) => group.keys as readonly string[]);
  assert.deepEqual([...keys].sort(), Object.keys(dashboardDestinations).sort());
  for (const [tab, filters] of Object.values(dashboardDestinations)) {
    assert.ok(Object.hasOwn(tabRoles, tab));
    for (const key of Object.keys(filters)) assert.ok(["status", "category"].includes(key));
  }
  assert.deepEqual(dashboardDestinations.partnerships, ["Enquiries", { category: "partnership" }]);
});

test("status labels and UTC event times are shown in readable local form", () => {
  assert.equal(humanize("pending_review"), "Awaiting review");
  assert.equal(humanize("enterprise"), "Enterprise");
  assert.equal(humanize("not_observed"), "Not observed");
  assert.equal(statusTone("approved"), "success");
  assert.equal(statusTone("quarantine"), "warning");
  assert.equal(statusTone("rejected"), "error");
  assert.equal(statusTone("something-new"), "neutral");
  assert.equal(formatTimestamp("2026-12-10T08:00:00.000Z", "en-GB", "Europe/Berlin"), "10 Dec 2026, 09:00");
  assert.equal(formatTimestamp("2026-07-01T08:00:00.000Z", "en-GB", "Europe/Berlin"), "1 Jul 2026, 10:00");
  assert.equal(formatTimestamp("not a date"), "not a date");
  assert.equal(formatTimestamp(null), "");
});
