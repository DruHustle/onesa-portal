"use client";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type FormEvent,
  type ReactNode,
} from "react";
import { api, setCsrf, ApiError } from "@/lib/api/client";
import { fileBase64 } from "@/components/application-form";
import { privateDocument } from "@/lib/api/transfers";
import { Infrastructure } from "./infrastructure";
import { BackgroundProcessing } from "./background-processing";
import { OwnerVerification } from "./owner-verification";
import { PrivacyGovernance } from "./privacy-governance";
import { EngineeringMemberships } from "./engineering-memberships";
import { adminAccountEntry, managedAdminEntry } from "@/lib/account-return";
import { accessLinkToken } from "@/lib/access-link";
import { AccessRequests } from "./access-requests";
import {ApplicationCv} from "./application-cv";
import { RecordPicker } from "./record-picker";
import { useUnsavedWork, WorkspaceDraftContext } from "./use-unsaved-work";
import { EditorialWorkspace } from "./editorial-workspace";
import {
  tabRoles,
  tabLabel,
  tabSummary,
  visibleGroups,
  groupLabel,
  canOpen,
  accountTab,
  dashboardGroups,
  dashboardDestinations,
  statusTone,
  humanize,
  formatTimestamp,
  applicationTransitions,
  labels,
  emptyQueue,
  sectionFromUrl,
  type Tab,
  type QueueState,
} from "./workspace-navigation";
import type { operations } from "@/lib/api/generated/schema";
import { OnesaWordmark } from "@/components/onesa-wordmark";
import { AccountBrand } from "@/features/account/account-brand";
import account from "@/features/account/account.module.css";
import styles from "./workspace.module.css";
type User =
  operations["login"]["responses"][200]["content"]["application/json"]["user"];
type Content =
  operations["createContent"]["responses"][201]["content"]["application/json"];
type Enquiry =
  operations["listEnquiries"]["responses"][200]["content"]["application/json"]["items"][number];
type Application =
  operations["listApplications"]["responses"][200]["content"]["application/json"]["items"][number];
type Document =
  operations["uploadDocument"]["responses"][201]["content"]["application/json"];
type Template =
  operations["listTemplates"]["responses"][200]["content"]["application/json"]["items"][number];
type Fact =
  operations["companyFactsRegistry"]["responses"][200]["content"]["application/json"]["items"][number];
type Audit =
  operations["auditHistory"]["responses"][200]["content"]["application/json"]["items"][number];
type Dashboard =
  operations["dashboardSummary"]["responses"][200]["content"]["application/json"];
type Settings =
  operations["getSettings"]["responses"][200]["content"]["application/json"];
const value = (d: FormData, key: string) => String(d.get(key) || "");
const nullable = (d: FormData, key: string) => value(d, key) || null;
const date = (d: FormData, key: string) =>
  value(d, key) ? new Date(value(d, key)).toISOString() : null;
const isoInput = (s: string | null) =>
  s
    ? new Date(new Date(s).getTime() - new Date(s).getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
function Field({
  label,
  name,
  defaultValue = "",
  type = "text",
  required = false,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  type?: string;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      {type === "datetime-local" ? " (your local time)" : ""}
      <input
        name={name}
        type={type}
        defaultValue={defaultValue}
        required={required}
      />
    </label>
  );
}
function Status({ value }: { value: string }) {
  return <span className={`admin-pill admin-pill-${statusTone(value)}`}>{humanize(value)}</span>;
}
function When({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{formatTimestamp(value)}</time> : null;
}
function Select<T extends string>({
  label,
  name,
  values,
  defaultValue,
}: {
  label: string;
  name: string;
  values: readonly T[];
  defaultValue?: string;
}) {
  return (
    <label>
      {label}
      <select aria-label={label} name={name} defaultValue={defaultValue}>
        {values.map((v) => (
          <option key={v} value={v}>
            {humanize(v)}
          </option>
        ))}
      </select>
    </label>
  );
}
/** The pages a visitor sees before the workspace opens, in the shared account style. */
function EntryPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className={account.shell}>
      <AccountBrand badge="PORTAL" href="/en" label="Onesa Company Portal" />
      <section className={account.card} aria-labelledby="entry-title">
        <h1 id="entry-title">{title}</h1>
        {children}
      </section>
    </main>
  );
}
/** Shown beside the save button when someone else saved the record first. */
function StaleRecord({ busy, onReload }: { busy: boolean; onReload: () => void }) {
  return (
    <div role="alert" className="admin-error">
      <p>
        Someone else changed this record while you were editing. Your text is
        still here but has not been saved. Copy anything you want to keep, then
        reload the record.
      </p>
      <button type="button" disabled={busy} onClick={onReload}>
        Reload record
      </button>
    </div>
  );
}
const plainErrors: Record<string, string> = {
  STALE_RECORD: "Not saved. Someone else changed this record.",
  SCANNER_UNAVAILABLE:
    "The security scanner is not available right now. The document was not scanned and nothing has changed. Try again later.",
};
/** A wrong password or code also answers 401; only other refusals mean the session ended. */
const sessionEnded = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 401 &&
  !["MFA", "MFA_REQUIRED", "CREDENTIALS"].includes(error.code || "");
export function AdminPortal({
  environment,
  accessEnabled = false,
  identityEnabled = false,
  engineeringEnabled = false,
  identityAdmin = null,
  identityAdminRequired = false,
  managedLogin = false,
  internalDocumentsUrl,
}: {
  environment?: "PRODUCTION" | "STAGING" | "DEVELOPMENT";
  accessEnabled?: boolean;
  identityEnabled?: boolean;
  engineeringEnabled?: boolean;
  identityAdmin?: string | null;
  identityAdminRequired?: boolean;
  managedLogin?: boolean;
  internalDocumentsUrl?: string;
}) {
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [noticeTone, setNoticeTone] = useState<"success" | "error">("success"),
    [navOpen, setNavOpen] = useState(false),
    [tab, setTab] = useState<Tab>("Dashboard"),
    [total, setTotal] = useState(0);
  const [accountEntry, setAccountEntry] = useState(() => managedLogin ? "/api/v1/auth/managed/start?next=%2Fadmin" : "/account?next=/admin");
  const [sessionAttempt,setSessionAttempt]=useState(0),[sessionError,setSessionError]=useState(''),[sessionChecking,setSessionChecking]=useState(false);
  const [queues, setQueues] = useState<Partial<Record<Tab, QueueState>>>({});
  const queue = queues[tab] || emptyQueue(),
    page = queue.page,
    search = queue.draftSearch;
  const setQueue = (patch: Partial<QueueState>) =>
    setQueues((old) => ({
      ...old,
      [tab]: { ...(old[tab] || emptyQueue()), ...patch },
    }));
  const setPage = (page: number) => setQueue({ page });
  const setSearch = (draftSearch: string) => setQueue({ draftSearch });
  const unsaved = useUnsavedWork(),
    navigate = unsaved.navigate;
  const listRequest = useRef<AbortController | null>(null),
    mutation = useRef(false),
    currentLocation = useRef("");
  const [listLoading, setListLoading] = useState(false),
    [listError, setListError] = useState(""),
    [expired, setExpired] = useState(false),
    [stale, setStale] = useState(false),
    [reloads, setReloads] = useState(0),
    [opened, setOpened] = useState(0);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null),
    [contents, setContents] = useState<Content[]>([]),
    [enquiries, setEnquiries] = useState<Enquiry[]>([]),
    [applications, setApplications] = useState<Application[]>([]),
    [files, setFiles] = useState<Document[]>([]),
    [templates, setTemplates] = useState<Template[]>([]),
    [users, setUsers] = useState<User[]>([]),
    [audits, setAudits] = useState<Audit[]>([]),
    [facts, setFacts] = useState<Fact[]>([]),
    [settings, setSettings] = useState<Settings | null>(null);
  const [enquiry, setEnquiry] = useState<Enquiry | null>(null),
    [application, setApplication] = useState<Application | null>(null),
    [document, setDocument] = useState<Document | null>(null),
    [template, setTemplate] = useState<Template | null>(null),
    [editUser, setEditUser] = useState<User | null>(null);
  const [recovery, setRecovery] = useState<string[]>([]);
  async function perform(fn: () => Promise<void>, success = "Saved") {
    if (mutation.current) return;
    mutation.current = true;
    const release = unsaved.beginMutation();
    setBusy(true);
    setNotice("");
    setStale(false);
    try {
      await fn();
      setNoticeTone("success");
      setNotice(success);
    } catch (e) {
      setNoticeTone("error");
      if (sessionEnded(e)) setExpired(true);
      if (e instanceof ApiError && e.code === "STALE_RECORD") setStale(true);
      setNotice(
        sessionEnded(e)
          ? "Not saved. Your session has expired."
          : e instanceof ApiError
          ? plainErrors[e.code || ""] || `${e.message} · Request ${e.requestId || e.status}`
          : e instanceof Error
            ? e.message
            : "Request failed",
      );
    } finally {
      mutation.current = false;
      release();
      setBusy(false);
    }
  }
  useEffect(() => {
    const url = new URL(window.location.href),
      initial = sectionFromUrl(url);
    setTab(initial);
    setQueues({
      [initial]: {
        ...emptyQueue(),
        page: Math.max(
          1,
          Math.min(10000, Number(url.searchParams.get("page")) || 1),
        ),
        search: url.searchParams.get("search") || "",
        draftSearch: url.searchParams.get("search") || "",
        status: url.searchParams.get("status") || undefined,
        category: url.searchParams.get("category") || undefined,
      },
    });
    const signIn = managedLogin ? managedAdminEntry(url) : adminAccountEntry(url);
    setAccountEntry(signIn);
    if (!managedLogin && accessLinkToken(window.location.hash)) { window.location.replace("/account?next=/admin" + window.location.hash); return; }
    const sessionRequest=new AbortController();setSessionChecking(true);setSessionError('');
    api
      .GET("/api/v1/auth/me",{signal:sessionRequest.signal})
      .then((r) => {
        if (r.data&&!sessionRequest.signal.aborted) {
          setUser(r.data.user);
          if (
            !(tabRoles[initial] as readonly string[]).includes(r.data.user.role)
          )
            setTab("Dashboard");
          setCsrf(r.data.csrf);
        }
      })
      .catch(error => {
        if (sessionRequest.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          if (!managedLogin) window.location.replace(signIn);
          return;
        }
        setSessionError(error instanceof ApiError && error.status === 403
          ? "Access to this Portal session was denied. Use an approved account."
          : "We could not check your Portal session. The service may be unavailable. Retry the session check or sign in when it recovers.");
      })
      .finally(() => {if(!sessionRequest.signal.aborted){setLoading(false);setSessionChecking(false);}});
    return()=>sessionRequest.abort();
  }, [sessionAttempt]);
  async function load(current: Tab = tab, p = page, q = queue.search) {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setListLoading(true);
    setListError("");
    const query = {
      page: p,
      limit: 20,
      search: q,
      status: queue.status,
      category: queue.category,
    };
    try {
      switch (current) {
        case "Dashboard": {
          const r = await api.GET("/api/v1/admin/dashboard");
          if (controller.signal.aborted) return;
          setDashboard(r.data!);
          break;
        }
        case "Content": {
          const r = await api.GET("/api/v1/admin/content", {
            params: { query },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setContents(r.data!.items);
          setTotal(r.data!.total);
          break;
        }
        case "Enquiries": {
          const r = await api.GET("/api/v1/admin/enquiries", {
            params: { query },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setEnquiries(r.data!.items);
          setTotal(r.data!.total);
          break;
        }
        case "Applications": {
          const r = await api.GET("/api/v1/admin/applications", {
            params: { query },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setApplications(r.data!.items);
          setTotal(r.data!.total);
          break;
        }
        case "Documents": {
          const r = await api.GET("/api/v1/admin/files", {
            params: { query },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setFiles(r.data!.items);
          setTotal(r.data!.total);
          break;
        }
        case "Templates": {
          const r = await api.GET("/api/v1/admin/templates", {
            params: { query },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setTemplates(r.data!.items);
          setTotal(r.data!.total);
          break;
        }
        case "Users": {
          if (identityAdminRequired) return;
          const r = await api.GET("/api/v1/admin/users", {
            params: { query },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setUsers(r.data!.items);
          setTotal(r.data!.total);
          break;
        }
        case "Audit": {
          const r = await api.GET("/api/v1/admin/audit", {
            params: { query },
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setAudits(r.data!.items);
          setTotal(r.data!.total);
          break;
        }
        case "Facts": {
          const r = await api.GET("/api/v1/admin/facts");
          if (controller.signal.aborted) return;
          setFacts(r.data!.items);
          break;
        }
        case "Settings": {
          const r = await api.GET("/api/v1/admin/settings");
          if (controller.signal.aborted) return;
          setSettings(r.data!);
          break;
        }
        default:
          break;
      }
    } catch (error) {
      if (!controller.signal.aborted && sessionEnded(error)) setExpired(true);
      else if (!controller.signal.aborted) {
        const message =
          error instanceof ApiError
            ? error.status === 403
              ? "You do not have access to this queue."
              : `${error.message} · Reference ${error.requestId || error.status}`
            : "The service could not be reached. Try loading again.";
        setListError(message);
      }
    } finally {
      if (!controller.signal.aborted) setListLoading(false);
    }
  }
  useEffect(() => {
    if (user && (tabRoles[tab] as readonly string[]).includes(user.role))
      void load();
    return () => listRequest.current?.abort();
  }, [user, tab, page, queue.search, queue.status, queue.category, identityAdminRequired]);
  useEffect(() => {
    if (!user) return;
    const url = new URL(window.location.href);
    url.searchParams.set("section", tab);
    url.searchParams.set("page", String(page));
    for (const [key, value] of Object.entries({
      search: queue.search,
      status: queue.status,
      category: queue.category,
    })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(window.history.state, "", url);
    currentLocation.current = url.href;
  }, [user, tab, page, queue.search, queue.status, queue.category]);
  useEffect(() => {
    const back = () => {
      const url = new URL(window.location.href),
        next = sectionFromUrl(url);
      if (next === "Users" && identityAdminRequired) {
        if (identityAdmin) navigate(() => window.location.assign(identityAdmin));
        else setTab("Users");
        return;
      }
      if (user && !(tabRoles[next] as readonly string[]).includes(user.role))
        return;
      const previous = new URL(window.location.href);
      previous.searchParams.set("section", tab);
      let moved = false;
      navigate(() => {
        moved = true;
        setTab(next);
        setQueues((old) => ({
          ...old,
          [next]: {
            ...emptyQueue(),
            page: Math.max(1, Number(url.searchParams.get("page")) || 1),
            search: url.searchParams.get("search") || "",
            draftSearch: url.searchParams.get("search") || "",
            status: url.searchParams.get("status") || undefined,
            category: url.searchParams.get("category") || undefined,
          },
        }));
      });
      if (!moved)
        window.history.replaceState(
          window.history.state,
          "",
          currentLocation.current || previous,
        );
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [tab, user, identityAdmin, identityAdminRequired]);
  function openSection(next: Tab, filters?: Partial<QueueState>) {
    navigate(() => {
      listRequest.current?.abort();
      const url = new URL(window.location.href);
      url.searchParams.set("section", next);
      window.history.pushState(window.history.state, "", url);
      if (filters)
        setQueues((old) => ({
          ...old,
          [next]: { ...emptyQueue(), ...filters },
        }));
      setTab(next);
      setTotal(0);
      setNotice("");
      setStale(false);
      setNavOpen(false);
    });
  }
  /** Open a record from a list. On narrow screens the record sits below the list, so move there. */
  function openRecord(select: () => void) {
    navigate(() => {
      select();
      setStale(false);
      setOpened((count) => count + 1);
    });
  }
  useLayoutEffect(() => {
    if (!opened || !window.matchMedia("(max-width: 959px)").matches) return;
    const detail = window.document.querySelector<HTMLElement>("[data-record-detail]");
    detail?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    detail?.scrollIntoView({ block: "start" });
  }, [opened]);
  /** Replace the open record with the saved version; typed text stays until that version has arrived. */
  function reloadRecord(find: () => Promise<boolean>) {
    if (!window.confirm("Reload this record? Text you have not saved will be replaced by the latest saved version.")) return;
    void perform(async () => {
      if (!(await find())) throw new Error("This record could not be found. It may have been deleted.");
      setReloads((count) => count + 1);
      await refresh();
    }, "Latest version loaded");
  }
  /** After signing in again in another tab, pick up that session here without losing typed text. */
  async function resumeSession() {
    setSessionChecking(true);
    setListError("");
    try {
      const { data } = await api.GET("/api/v1/auth/me");
      if (data!.user.id !== user?.id) {
        setListError(`You are now signed in as ${data!.user.email}. Sign in as ${user?.email} to continue here, or reload this page.`);
        return;
      }
      setCsrf(data!.csrf);
      setExpired(false);
      setNotice("");
      setUser(data!.user);
    } catch (error) {
      setListError(sessionEnded(error) ? "You are not signed in yet." : "Your session could not be checked. Try again.");
    } finally {
      setSessionChecking(false);
    }
  }
  useEffect(() => {
    if (user) window.document.title = `${tabLabel[tab]} | Onesa Company Portal`;
  }, [user, tab]);
  useLayoutEffect(() => {
    if (user) window.document.getElementById("workspace-heading")?.focus();
  }, [tab]);
  // Escape closes the phone section menu wherever focus is: Safari does not
  // focus a button on click, so a handler on the menu alone would miss it.
  useEffect(() => {
    if (!navOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setNavOpen(false);
      window.document.querySelector<HTMLButtonElement>(".admin-nav-toggle")?.focus();
    };
    window.document.addEventListener("keydown", close);
    return () => window.document.removeEventListener("keydown", close);
  }, [navOpen]);
  const refresh = () => load();
  function submitted(fn: (data: FormData) => Promise<void>) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget;
      const data = new FormData(form);
      void perform(async () => {
        try {
          await fn(data);
          unsaved.saved(form);
        } finally {
          for (const input of form.querySelectorAll<HTMLInputElement>(
            "input[type=password],input[name=stepUpCode]",
          ))
            input.value = "";
        }
      });
    };
  }
  async function download(id: string, filename?:string) {
    await perform(async () => {
      const blob = await privateDocument(id);
      const url = URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = url;
      a.download = filename||files.find((f) => f.id === id)?.filename || "document.pdf";
      a.hidden = true;
      window.document.body.append(a);
      a.click();
      window.setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 1000);
    }, "Download authorized");
  }
  if (loading) return <EntryPage title="Company administration"><p role="status">Checking your Portal session…</p></EntryPage>;
  if (!user)
    return (
      <EntryPage title="Sign in">
        {sessionError && (
          <div role="alert" className={account.notice}>
            <p>{sessionError}</p>
            <button type="button" className="button secondary" disabled={sessionChecking} onClick={() => setSessionAttempt((value) => value + 1)}>
              Retry session check
            </button>
          </div>
        )}
        {sessionChecking && <p role="status">Checking your Portal session…</p>}
        <p><a className={`button ${account.action}`} href={accountEntry}>{managedLogin ? "Sign in with Onesa" : "Continue with Onesa"}</a></p>
        {managedLogin && <p><a href="/account/register?next=/admin">Request administrator access</a></p>}
        {recovery.length > 0 && (
          <div className={account.notice}>
            <p>Save these one-use recovery codes securely:</p>
            <pre>{recovery.join("\n")}</pre>
            <button type="button" className="button secondary" onClick={() => setRecovery([])}>
              I have saved the codes
            </button>
          </div>
        )}
        {notice && <p role="status" className={account.notice}>{notice}</p>}
      </EntryPage>
    );
  const groups = visibleGroups(user.role, identityAdminRequired);
  const locked = busy || unsaved.pending;
  const listTab = ![
    "Dashboard",
    "Facts",
    "Settings",
    "Security",
    "Governance & Compliance",
    "Background Processing",
    "Infrastructure",
  ].includes(tab);
  const filtered = !!(queue.search || queue.status || queue.category);
  return (
    <WorkspaceDraftContext.Provider value={unsaved.controller}><div className={`admin-shell admin-workspace-shell ${styles.workspace}`}>
      <a
        className="skip-link"
        href="#workspace-heading"
        onClick={(event) => {
          event.preventDefault();
          window.document.getElementById("workspace-heading")?.focus();
        }}
      >
        Skip to section content
      </a>
      <header className="admin-topbar">
        <div className="admin-brand">
          <OnesaWordmark href="/en" />
          <div className="admin-title">
            <small>Onesa Company Portal · Administration</small>
            <h1>Company workspace</h1>
          </div>
          {environment && (
            <span className="environment-label">{environment}</span>
          )}
        </div>
        <div className="admin-account">
          <p className="admin-account-identity">
            <span className="admin-account-email">{user.email}</span>
            <span className="admin-account-role">
              {labels[user.role] || user.role}
              {managedLogin && <span className="admin-account-source"> · Signed in with Onesa Identity</span>}
            </span>
          </p>
          <div className="admin-account-actions">
            <button
              type="button"
              className="admin-quiet"
              aria-current={tab === accountTab ? "page" : undefined}
              disabled={locked}
              onClick={() => openSection(accountTab)}
            >
              {tabLabel[accountTab]}
            </button>
            <button
              type="button"
              className="admin-quiet"
              onClick={() =>
                navigate(() => {
                  void perform(async () => {
                    const result = await api.POST("/api/v1/auth/logout", { body: {} });
                    setCsrf(undefined);
                    setUser(null);
                    const destination = managedLogin
                      ? result.response.headers.get("x-onesa-logout-url") ?? "/en"
                      : "/account?next=/admin";
                    window.location.replace(destination);
                  });
                })
              }
              disabled={locked}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <div className="admin-layout">
        <button
          type="button"
          className="admin-nav-toggle"
          aria-expanded={navOpen}
          aria-controls="admin-sections"
          onClick={() => setNavOpen((open) => !open)}
        >
          <span className="admin-nav-toggle-label">Sections</span>
          <span className="admin-nav-toggle-current">{tabLabel[tab]}</span>
        </button>
        <nav
          id="admin-sections"
          className="admin-nav"
          data-open={navOpen ? "true" : undefined}
          aria-label="Administration"
        >
          {groups.map((group) => (
            <div
              className="admin-nav-group"
              role="group"
              aria-labelledby={`admin-nav-${group.label.replaceAll(" ", "-").toLowerCase()}`}
              key={group.label}
            >
              <p
                className="admin-nav-label"
                id={`admin-nav-${group.label.replaceAll(" ", "-").toLowerCase()}`}
              >
                {group.label}
              </p>
              <ul>
                {group.tabs.map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      disabled={locked}
                      aria-current={tab === name ? "page" : undefined}
                      onClick={() => openSection(name)}
                    >
                      {tabLabel[name]}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="admin-nav-elsewhere">
            <div className="admin-nav-group" role="group" aria-labelledby="admin-nav-onesa-intranet">
              <p className="admin-nav-label" id="admin-nav-onesa-intranet">
                Onesa Intranet
              </p>
              <ul>
                <li>
                  <a className="admin-nav-link" href="/intranet">Intranet</a>
                </li>
                {internalDocumentsUrl && (
                  <li>
                    <a className="admin-nav-link" href={internalDocumentsUrl}>
                      Internal Documents
                      <span className="admin-exit-mark" aria-hidden="true">↗</span>
                      <span className="admin-visually-hidden">, leaves Company Portal</span>
                    </a>
                  </li>
                )}
              </ul>
            </div>
          {identityAdminRequired && canOpen(user.role, "Users") && (
            <div className="admin-nav-exit">
              <p className="admin-nav-label">Staff and administrators</p>
              {identityAdmin ? (
                <a href={identityAdmin} referrerPolicy="no-referrer">
                  Manage in Onesa Identity
                  <span className="admin-exit-mark" aria-hidden="true">↗</span>
                  <span className="admin-visually-hidden">, leaves Company Portal</span>
                </a>
              ) : (
                <p role="status">Managed in Onesa Identity. The administration link is not configured for this deployment.</p>
              )}
            </div>
          )}
          </div>
        </nav>
        <main className="admin-body" id="admin-main">
          <fieldset
            className="admin-content"
            aria-label="Administration tasks"
            disabled={locked}
            onFocusCapture={unsaved.focus}
            onChangeCapture={unsaved.input}
          >
            <div className="admin-section-head">
              <p className="admin-eyebrow">{groupLabel(tab)}</p>
              <h2 id="workspace-heading" tabIndex={-1}>
                {tabLabel[tab]}
              </h2>
              {tabSummary[tab] && (
                <p className="admin-section-summary">{tabSummary[tab]}</p>
              )}
            </div>
            {unsaved.dirty && (
              <p role="status" className="admin-unsaved">
                Unsaved changes — save before leaving this task.
              </p>
            )}
            {expired && (
              <div role="alert" className="admin-error">
                <p>
                  Your session has expired. Sign in again in a new tab, then come
                  back here to continue; unsaved fields remain on this page.
                  {listError && <> <strong>{listError}</strong></>}
                </p>
                <a href={accountEntry} target="_blank" rel="noopener">
                  Sign in again
                  <span className="admin-visually-hidden"> (opens a new tab)</span>
                </a>
                <button type="button" disabled={sessionChecking} onClick={() => void resumeSession()}>
                  I have signed in
                </button>
              </div>
            )}
            {listError && !expired && (
              <div role="alert" className="admin-error">
                <p>{listError}</p>
                <button disabled={listLoading} onClick={() => void load()}>
                  Try loading again
                </button>
              </div>
            )}
            {listLoading && <p role="status" className="admin-loading">Loading this queue…</p>}
            <p
              role="status"
              className={`admin-notice${!busy && noticeTone === "error" ? " admin-notice-error" : ""}`}
              data-workspace-notice="true"
            >
              {busy ? "Working…" : notice}
            </p>
            {listTab && (
              <div className="admin-toolbar">
                <form
                  className="admin-filters"
                  role="search"
                  aria-label="Filter this queue"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setQueue({ page: 1, search: search.trim() });
                  }}
                >
                  <label className="admin-search">
                    Search records
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                  {(
                    ["Content", "Enquiries", "Applications", "Documents"] as Tab[]
                  ).includes(tab) && (
                    <label>
                      Filter by status
                      <select
                        value={queue.status || ""}
                        onChange={(event) =>
                          navigate(() =>
                            setQueue({
                              page: 1,
                              status: event.target.value || undefined,
                            }),
                          )
                        }
                      >
                        <option value="">All statuses</option>
                        {(tab === "Content"
                          ? ["draft", "published", "archived"]
                          : tab === "Enquiries"
                            ? ["new", "active", "closed"]
                            : tab === "Applications"
                              ? [
                                  "new",
                                  "review",
                                  "interview",
                                  "rejected",
                                  "hired",
                                ]
                              : ["pending", "approved", "rejected"]
                        ).map((status) => (
                          <option key={status} value={status}>
                            {labels[status] || status}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <span className="admin-filter-actions">
                    <button type="submit">Search</button>
                    <button
                      type="button"
                      className="admin-quiet"
                      disabled={locked}
                      onClick={() =>
                        navigate(() =>
                          setQueues((old) => ({ ...old, [tab]: emptyQueue() })),
                        )
                      }
                    >
                      Reset filters
                    </button>
                  </span>
                </form>
                <div className="admin-pagination">
                  <span aria-live="polite">
                    Page {page} · {total} {total===1?"record":"records"}
                  </span>
                  {filtered && (
                    <span className="admin-active-filters">
                      Active filters:{" "}
                      {[queue.search, queue.status && humanize(queue.status), queue.category && humanize(queue.category)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                  <span className="admin-pager">
                    <button
                      type="button"
                      disabled={listLoading || busy || page <= 1}
                      onClick={() => setPage(page - 1)}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={listLoading || busy || page * 20 >= total}
                      onClick={() => setPage(page + 1)}
                    >
                      Next
                    </button>
                  </span>
                </div>
                {!listLoading && !listError && total === 0 && (
                  <p className="admin-empty">
                    {filtered
                      ? "No results match these filters."
                      : "There are no records in this queue yet."}
                  </p>
                )}
              </div>
            )}
            {tab === "Infrastructure" && ["owner", "administrator"].includes(user.role) && <Infrastructure />}
            {tab === "Background Processing" &&
              ["owner", "administrator"].includes(user.role) && (
                <BackgroundProcessing />
              )}
            {tab === "Governance & Compliance" &&
              ["owner", "administrator"].includes(user.role) && (
                <OwnerVerification managed={managedLogin}><PrivacyGovernance role={user.role} /></OwnerVerification>
              )}
            {tab === "Dashboard" && dashboard && (
              <div className="admin-overview">
                <div className="admin-overview-cards">
                  {dashboardGroups.map((group) => {
                    const rows = group.keys.filter(
                      (key) => typeof dashboard[key] === "number",
                    );
                    return rows.length ? (
                      <section className="admin-card admin-queue-card" key={group.label} aria-labelledby={`overview-${group.keys[0]}`}>
                        <h3 id={`overview-${group.keys[0]}`}>{group.label}</h3>
                        <ul>
                          {rows.map((key) => {
                            const value = dashboard[key] as number;
                            const destination = dashboardDestinations[key];
                            const content = (
                              <>
                                <span className="admin-queue-label">{labels[key] || key}</span>{" "}
                                <strong className="admin-queue-count" data-zero={value === 0 ? "true" : undefined}>{value}</strong>
                              </>
                            );
                            return (
                              <li key={key}>
                                {destination && canOpen(user.role, destination[0]) ? (
                                  <button type="button" className="admin-queue-row" onClick={() => openSection(...destination)}>
                                    {content}
                                    <span className="admin-queue-go" aria-hidden="true">›</span>
                                  </button>
                                ) : (
                                  <span className="admin-queue-row">{content}</span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ) : null;
                  })}
                </div>
                <p className="admin-publication">
                  <span className="admin-publication-label">Publication</span>{" "}
                  <span
                    className={`admin-pill admin-pill-${
                      dashboard.publicationStage === "prelaunch"
                        ? "info"
                        : dashboard.releaseReady
                          ? "success"
                          : "warning"
                    }`}
                  >
                    {dashboard.publicationStage === "prelaunch"
                      ? "Pre-launch: features are on, legal review comes later"
                      : dashboard.releaseReady
                        ? "Launch requirements approved"
                        : "Launch on hold until company details and legal texts are approved"}
                  </span>
                </p>
              </div>
            )}
            {tab === "Content" && (
              <EditorialWorkspace
                items={contents} draftDirty={unsaved.draftDirty}
                role={user.role}
                busy={busy}
                refresh={refresh}
                navigate={navigate}
                perform={perform}
                submitted={submitted}
              />
            )}
            {tab === "Enquiries" && (
              <div className="admin-grid admin-master-detail">
                <div className="admin-list">
                  {enquiries.length === 0 && <p>No enquiries.</p>}
                  {enquiries.map((e) => (
                    <button
                      key={e.id}
                      disabled={busy || unsaved.pending}
                      aria-pressed={enquiry?.id === e.id}
                      onClick={() => openRecord(() => setEnquiry(e))}
                    >
                      {e.name} · {e.organization}
                      <small>
                        <Status value={e.status} /> · {humanize(e.category)} · <When value={e.created_at} />
                      </small>
                    </button>
                  ))}
                </div>
                {!enquiry && enquiries.length > 0 && (
                  <p className="admin-placeholder">Select an enquiry to read it, assign staff and plan a follow-up.</p>
                )}
                {enquiry && (
                  <form
                    data-workspace-draft
                    data-record-detail
                    key={`${enquiry.id}:${reloads}`}
                    className={`admin-card ${styles.detail}`}
                    onSubmit={submitted(async (d) => {
                      const r = await api.PATCH(
                        "/api/v1/admin/enquiries/{id}",
                        {
                          params: { path: { id: enquiry.id } },
                          body: {
                            status: value(d, "status") as Enquiry["status"],
                            notes: value(d, "notes"),
                            ownerId: nullable(d, "ownerId"),
                            followUpAt: date(d, "followUpAt"),
                            expected: {
                              status: enquiry.status,
                              notes: enquiry.notes,
                              ownerId: enquiry.owner_id,
                              followUpAt: enquiry.follow_up_at,
                            },
                          },
                        },
                      );
                      setEnquiry(r.data!);
                      await refresh();
                    })}
                  >
                    <h2 tabIndex={-1}>{enquiry.name}</h2>
                    <p className="admin-record-meta">
                      <a href={`mailto:${enquiry.email}`}>{enquiry.email}</a> · {humanize(enquiry.category)} · <When value={enquiry.created_at} />
                    </p>
                    <p style={{ whiteSpace: "pre-wrap" }}>{enquiry.message}</p>
                    <Select
                      label="Status"
                      name="status"
                      values={
                        enquiry.status === "closed"
                          ? ["closed", "active"]
                          : ["new", "active", "closed"]
                      }
                      defaultValue={enquiry.status}
                    />
                    <RecordPicker
                      kind="staff"
                      label="Assigned staff"
                      name="ownerId"
                      initial={enquiry.owner_id || undefined}
                      key={enquiry.id}
                    />
                    <Field
                      label="Follow-up"
                      name="followUpAt"
                      type="datetime-local"
                      defaultValue={isoInput(enquiry.follow_up_at)}
                    />
                    <label>
                      Internal notes
                      <textarea
                        name="notes"
                        rows={5}
                        defaultValue={enquiry.notes}
                      />
                    </label>
                    {stale && (
                      <StaleRecord
                        busy={busy}
                        onReload={() =>
                          reloadRecord(async () => {
                            const r = await api.GET("/api/v1/admin/enquiries", {
                              params: { query: { search: enquiry.email, limit: 100 } },
                            });
                            const latest = r.data!.items.find((item) => item.id === enquiry.id);
                            if (latest) setEnquiry(latest);
                            return !!latest;
                          })
                        }
                      />
                    )}
                    <button className="button" disabled={busy || unsaved.pending}>
                      Update enquiry
                    </button>
                    <div className="admin-actions admin-danger-zone">
                      <button
                        type="button"
                        className="admin-danger"
                        disabled={busy || unsaved.pending}
                        onClick={() =>
                          void perform(async () => {
                            if (
                              !window.confirm(
                                `Delete the enquiry from ${enquiry.name} (${enquiry.email})? Reference: ${enquiry.id}. This removes the enquiry and its notes; audit and required erasure evidence remain. This cannot be undone here. Preservation holds can block deletion.`,
                              )
                            )
                              throw new Error(
                                "Deletion cancelled. No record was changed.",
                              );
                            await api.DELETE("/api/v1/admin/enquiries/{id}", {
                              params: { path: { id: enquiry.id } },
                              body: {},
                            });
                            setEnquiry(null);
                            await refresh();
                          }, "Deleted")
                        }
                      >
                        Delete personal data
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
            {tab === "Applications" && (
              <div className="admin-grid admin-master-detail">
                <div className="admin-list">
                  {applications.length === 0 && <p>No applications.</p>}
                  {applications.map((a) => (
                    <button
                      key={a.id}
                      disabled={busy || unsaved.pending}
                      aria-pressed={application?.id === a.id}
                      onClick={() => openRecord(() => setApplication(a))}
                    >
                      {a.name}
                      <small>
                        <Status value={a.status} /> · <When value={a.created_at} />
                      </small>
                    </button>
                  ))}
                </div>
                {!application && applications.length > 0 && (
                  <p className="admin-placeholder">Select an application to review it, open the CV and record a decision.</p>
                )}
                {application && (
                  <form
                    data-workspace-draft
                    data-record-detail
                    key={`${application.id}:${reloads}`}
                    className={`admin-card ${styles.detail}`}
                    onSubmit={submitted(async (d) => {
                      const r = await api.PATCH(
                        "/api/v1/admin/applications/{id}",
                        {
                          params: { path: { id: application.id } },
                          body: {
                            status: value(d, "status") as Application["status"],
                            notes: value(d, "notes"),
                            deleteAfter: date(d, "deleteAfter") || undefined,
                            expected: {
                              status: application.status,
                              notes: application.notes,
                            },
                          },
                        },
                      );
                      setApplication(r.data!);
                      await refresh();
                    })}
                  >
                    <h2 tabIndex={-1}>{application.name}</h2>
                    <p className="admin-record-meta"><a href={`mailto:${application.email}`}>{application.email}</a> · <When value={application.created_at} /></p>
                    <p style={{ whiteSpace: "pre-wrap" }}>{application.message}</p>
                    <Select
                      label="Status"
                      name="status"
                      values={applicationTransitions[application.status]}
                      defaultValue={application.status}
                    />
                    <Field
                      label="Delete after"
                      name="deleteAfter"
                      type="datetime-local"
                      defaultValue={isoInput(application.delete_after)}
                    />
                    <label>
                      Review notes
                      <textarea
                        name="notes"
                        rows={5}
                        defaultValue={application.notes}
                      />
                    </label>
                    {stale && (
                      <StaleRecord
                        busy={busy}
                        onReload={() =>
                          reloadRecord(async () => {
                            const r = await api.GET("/api/v1/admin/applications", {
                              params: { query: { search: application.email, limit: 100 } },
                            });
                            const latest = r.data!.items.find((item) => item.id === application.id);
                            if (latest) setApplication(latest);
                            return !!latest;
                          })
                        }
                      />
                    )}
                    <button className="button" disabled={busy || unsaved.pending}>
                      Update application
                    </button>
                    <div className="admin-actions">
                      <ApplicationCv key={application.file_id} fileId={application.file_id} busy={busy} onDownload={filename=>void download(application.file_id,filename)}/>
                    </div>
                    <div className="admin-actions admin-danger-zone">
                      <button
                        type="button"
                        className="admin-danger"
                        disabled={busy || unsaved.pending}
                        onClick={() =>
                          void perform(async () => {
                            if (
                              !window.confirm(
                                `Delete the application from ${application.name} (${application.email})? Reference: ${application.id}. This removes the application, notes and linked CV; file cleanup is queued. Audit and required erasure evidence remain. There is no Undo here. Preservation holds can block deletion.`,
                              )
                            )
                              throw new Error(
                                "Deletion cancelled. No record was changed.",
                              );
                            await api.DELETE(
                              "/api/v1/admin/applications/{id}",
                              {
                                params: { path: { id: application.id } },
                                body: {},
                              },
                            );
                            setApplication(null);
                            await refresh();
                          }, "Application removed; CV storage deletion queued")
                        }
                      >
                        Delete application and CV
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
            {tab === "Documents" && (
              <div className={`admin-grid admin-master-detail ${styles.documents}`}>
                <div className="admin-list">
                  {files.length === 0 && <p>No documents.</p>}
                  {files.map((f) => (
                    <button
                      key={f.id}
                      aria-pressed={document?.id === f.id}
                      onClick={() => openRecord(() => setDocument(f))}
                    >
                      {f.title}
                      <small>
                        {f.classification !== "applicant" && <><Status value={f.approval} /> · </>}{humanize(f.classification)} · Scan: {humanize(f.scan_status)} ·
                        v{f.version}
                        {f.archived ? " · archived" : ""}
                      </small>
                    </button>
                  ))}
                </div>
                {!document && files.length > 0 && (
                  <p className={`admin-placeholder ${styles.detail}`}>Select a document to download it, scan it or record an approval.</p>
                )}
                {document && (
                  <div className={`admin-card ${styles.detail}`} data-record-detail>
                    <h2 tabIndex={-1}>{document.title}</h2>
                    <p className="admin-record-meta">
                      Scan: {humanize(document.scan_status)} · version {document.version}
                    </p>
                    <div className="admin-actions">
                      <button onClick={() => void download(document.id)}>
                        Download
                      </button>
                      {["owner", "administrator"].includes(user.role) && (
                        <button
                          onClick={() =>
                            void perform(async () => {
                              const r = await api.POST(
                                "/api/v1/admin/files/{id}/scan",
                                {
                                  params: { path: { id: document.id } },
                                  body: {},
                                },
                              );
                              setDocument(r.data!);
                              await refresh();
                            }, "Scan completed")
                          }
                        >
                          Scan again
                        </button>
                      )}
                    </div>
                    {document.classification !== "applicant" && (
                      <form
                        data-workspace-draft
                        key={`${document.id}:${reloads}`}
                        onSubmit={submitted(async (d) => {
                          const r = await api.PATCH(
                            "/api/v1/admin/files/{id}",
                            {
                              params: { path: { id: document.id } },
                              body: {
                                title: value(d, "title"),
                                classification: value(d, "classification") as
                                  "public" | "internal" | "confidential",
                                approval: value(
                                  d,
                                  "approval",
                                ) as Document["approval"],
                                reviewAt: date(d, "reviewAt"),
                                archived: d.get("archived") === "on",
                                expected: {
                                  title: document.title,
                                  classification: document.classification,
                                  approval: document.approval,
                                  reviewAt: document.review_at,
                                  archived: document.archived,
                                },
                              },
                            },
                          );
                          setDocument(r.data!);
                          await refresh();
                        })}
                      >
                        <Field
                          label="Title"
                          name="title"
                          defaultValue={document.title}
                        />
                        <Select
                          label="Classification"
                          name="classification"
                          values={["internal", "confidential", "public"]}
                          defaultValue={document.classification}
                        />
                        <Select
                          label="Approval"
                          name="approval"
                          values={["pending", "approved", "rejected"]}
                          defaultValue={document.approval}
                        />
                        <Field
                          label="Review date"
                          name="reviewAt"
                          type="datetime-local"
                          defaultValue={isoInput(document.review_at)}
                        />
                        <label className="check">
                          <input
                            name="archived"
                            type="checkbox"
                            defaultChecked={document.archived}
                          />
                          Archived
                        </label>
                        {stale && (
                          <StaleRecord
                            busy={busy}
                            onReload={() =>
                              reloadRecord(async () => {
                                const r = await api.GET("/api/v1/admin/files/{id}", {
                                  params: { path: { id: document.id } },
                                });
                                setDocument(r.data!);
                                return true;
                              })
                            }
                          />
                        )}
                        <button className="button" disabled={busy || unsaved.pending}>
                          Save approval and classification
                        </button>
                      </form>
                    )}
                  </div>
                )}
                {user.role !== "hr" && (
                  <form
                    data-workspace-draft
                    className={`admin-card ${styles.upload}`}
                    onSubmit={submitted(async (d) => {
                      const f = d.get("file") as File;
                      await api.POST("/api/v1/admin/files", {
                        body: {
                          filename: f.name,
                          base64: await fileBase64(f),
                          title: value(d, "title"),
                          classification: value(d, "classification") as
                            "public" | "internal" | "confidential",
                          reviewAt: date(d, "reviewAt"),
                          association: value(d, "association"),
                          parentId: nullable(d, "parentId") || undefined,
                        },
                      });
                      await refresh();
                    })}
                  >
                    <h2>Upload document</h2>
                    <Field label="Title" name="title" required />
                    <Select
                      label="Classification"
                      name="classification"
                      values={["internal", "confidential", "public"]}
                    />
                    <Field
                      label="Review date"
                      name="reviewAt"
                      type="datetime-local"
                    />
                    <Field label="Associated record" name="association" />
                    <RecordPicker
                      kind="document"
                      label="Previous document version (optional)"
                      name="parentId"
                    />
                    <label>
                      PDF or image (up to 10 MB)
                      <input
                        type="file"
                        name="file"
                        accept="application/pdf,image/png,image/jpeg,image/webp,.pdf"
                        required
                      />
                    </label>
                    <button className="button" disabled={busy || unsaved.pending}>
                      Upload to quarantine
                    </button>
                  </form>
                )}
              </div>
            )}
            {tab === "Templates" && (
              <div className="admin-grid admin-master-detail">
                <div className="admin-list">
                  {templates.map((t) => (
                    <button
                      key={t.key}
                      aria-pressed={template?.key === t.key}
                      onClick={() => openRecord(() => setTemplate(t))}
                    >
                      {t.title}
                      <small>
                        <Status value={t.status} /> · {t.locale.toUpperCase()} · v{t.version}
                      </small>
                    </button>
                  ))}
                </div>
                {!template && templates.length > 0 && (
                  <p className="admin-placeholder">Select a template to edit its text or generate a private PDF.</p>
                )}
                {template && (
                  <div className={`admin-card ${styles.detail}`} data-record-detail>
                    <h2 tabIndex={-1}>{template.title}</h2>
                    <form
                      data-workspace-draft
                      key={template.key}
                      onSubmit={submitted(async (d) => {
                        const r = await api.PUT(
                          "/api/v1/admin/templates/{key}",
                          {
                            params: { path: { key: template.key } },
                            body: {
                              title: value(d, "title"),
                              locale: value(d, "locale") as "en" | "de",
                              body: value(d, "body"),
                              status: value(d, "status") as Template["status"],
                              version: template.version,
                            },
                          },
                        );
                        setTemplate(r.data!);
                        await refresh();
                      })}
                    >
                      <Field
                        label="Title"
                        name="title"
                        defaultValue={template.title}
                      />
                      <Select
                        label="Language"
                        name="locale"
                        values={["en", "de"]}
                        defaultValue={template.locale}
                      />
                      <label>
                        Template text
                        <textarea
                          name="body"
                          rows={16}
                          defaultValue={template.body}
                        />
                      </label>
                      <Select
                        label="Approval"
                        name="status"
                        values={["draft", "approved", "archived"]}
                        defaultValue={template.status}
                      />
                      <button className="button" disabled={busy || unsaved.pending}>
                        Save template
                      </button>
                    </form>
                    <div className="admin-actions">
                      <button
                        onClick={() =>
                          void perform(async () => {
                            await api.POST(
                              "/api/v1/admin/templates/{key}/generate",
                              {
                                params: { path: { key: template.key } },
                                body: { classification: "internal" },
                              },
                            );
                          }, "PDF generated. Review it in Documents.")
                        }
                      >
                        Generate private PDF
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {identityAdminRequired && tab === "Users" && (
              <div className="admin-card admin-exit-card" role="status">
                <p>Global user administration is managed in Onesa Identity, not Company Portal.</p>
                {identityAdmin ? <a href={identityAdmin} referrerPolicy="no-referrer">Open Onesa Identity</a> : <p>The Onesa Identity administration URL is not configured for this deployment.</p>}
              </div>
            )}
            {!identityAdminRequired && tab === "Users" && (
              <p>
                {identityEnabled && <><a href="/account?tab=access#access">Manage shared accounts and product access</a>. Normal product users register once from their Onesa account. </>}
                Normal access: register → verify email → owner approval. A
                Portal role grants business-workspace permissions. Engineering
                membership is separate, and the provider’s approved-email policy
                independently controls Docs access.
              </p>
            )}
            {!identityAdminRequired && tab === "Users" && (
              <div className="admin-grid admin-master-detail">
                <div className="admin-list">
                  <a href="/account/register?next=/admin">Request administrator access in Onesa Identity</a>
                  {users.map((u) => (
                    <button
                      key={u.id}
                      aria-pressed={editUser?.id === u.id}
                      onClick={() => openRecord(() => setEditUser(u))}
                    >
                      {u.email}
                      <small>
                        {labels[u.role] || u.role} ·{" "}
                        {u.disabled ? "Disabled" : "Active"}{" "}
                      </small>
                    </button>
                  ))}
                </div>
                {editUser && <form
                  data-workspace-draft
                  data-record-detail
                  key={editUser.id}
                  className={`admin-card ${styles.detail}`}
                  onSubmit={submitted(async (d) => {
                    await api.PATCH("/api/v1/admin/users/{id}", {
                        params: { path: { id: editUser.id } },
                        body: {
                          role: value(d, "role") as User["role"],
                          disabled: d.get("disabled") === "on",
                          resetMfa: d.get("resetMfa") === "on",
                          stepUp: {
                            password: value(d, "stepUpPassword"),
                            code: value(d, "stepUpCode"),
                          },
                        },
                      });
                    await refresh();
                  })}
                >
                  <h2 tabIndex={-1}>{editUser.email}</h2>
                  <details>
                    <summary>Technical reference</summary>
                    <code>{editUser.id}</code>
                  </details>
                  <Select
                    label="Role"
                    name="role"
                    values={[
                      "owner",
                      "administrator",
                      "editor",
                      "business",
                      "hr",
                      "viewer",
                    ]}
                    defaultValue={editUser.role}
                  />
                  {editUser && (
                    <>
                      <label className="check">
                        <input
                          name="disabled"
                          type="checkbox"
                          defaultChecked={editUser.disabled}
                        />
                        Disabled (revokes sessions)
                      </label>
                      {user.role === "owner" && (
                        <label className="check">
                          <input name="resetMfa" type="checkbox" />
                          Reset MFA after independently verifying the user’s
                          identity
                        </label>
                      )}
                      <p>
                        Confirm your own credentials for this change. A code
                        used to sign in cannot be reused.
                      </p>
                      <Field
                        label="Your current password"
                        name="stepUpPassword"
                        type="password"
                        required
                      />
                      <Field
                        label="Fresh authenticator or unused recovery code"
                        name="stepUpCode"
                        required
                      />
                    </>
                  )}
                  <button className="button" disabled={busy || unsaved.pending}>
                    Save user
                  </button>
                </form>}
              </div>
            )}
            {!identityAdminRequired && tab === "Users" && user.role === "owner" && (
              <>
                {accessEnabled && <AccessRequests />}
                {engineeringEnabled && <EngineeringMemberships />}
              </>
            )}
            {tab === "Audit" && (
              <div className={`table-wrap admin-table ${styles.audit}`} role="region" aria-label="Audit history records" tabIndex={0}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Action</th>
                      <th scope="col">Actor</th>
                      <th scope="col">Record</th>
                      <th scope="col">Request</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audits.map((a) => (
                      <tr key={a.id}>
                        <td><When value={a.created_at} /></td>
                        <td><code>{a.action}</code></td>
                        <td>{a.actor_email || a.actor_id || "System"}</td>
                        <td>{a.record_id}</td>
                        <td>{a.request_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {tab === "Facts" && (
              <div className="admin-grid">
                {facts.length === 0 && !listLoading && !listError && !expired && (
                  <p className="admin-empty">No company details have been set up yet. They appear here once they are added to the company register.</p>
                )}
                {facts.map((f) => (
                  <form
                    data-workspace-draft
                    key={f.key}
                    className="admin-card"
                    onSubmit={submitted(async (d) => {
                      await api.PUT("/api/v1/admin/facts/{key}", {
                        params: { path: { key: f.key } },
                        body: {
                          value: nullable(d, "value"),
                          status: value(d, "status") as Fact["status"],
                          source: value(d, "source"),
                        },
                      });
                      await refresh();
                    })}
                  >
                    <h2>{humanize(f.key)}</h2><details><summary>Technical reference</summary><code>{f.key}</code></details>
                    <Field
                      label="Value"
                      name="value"
                      defaultValue={f.value || ""}
                    />
                    <Select
                      label="Verification status"
                      name="status"
                      values={["missing", "supplied", "verified"]}
                      defaultValue={f.status}
                    />
                    <Field
                      label="Source / official verification reference"
                      name="source"
                      defaultValue={f.source}
                    />
                    <button className="button" disabled={busy || unsaved.pending}>
                      Record verification
                    </button>
                  </form>
                ))}
              </div>
            )}
            {tab === "Settings" && settings && (
              <div className="admin-grid">
                <form
                  data-workspace-draft
                  className="admin-card"
                  onSubmit={submitted(async (d) => {
                    await api.PUT("/api/v1/admin/settings", {
                      body: {
                        legal: {
                          impressumApproved:
                            d.get("impressumApproved") === "on",
                          privacyApproved: d.get("privacyApproved") === "on",
                          recruitmentApproved:
                            d.get("recruitmentApproved") === "on",
                          providersReviewed:
                            d.get("providersReviewed") === "on",
                        },
                        retention: {
                          enquiryDays: Number(value(d, "enquiryDays")),
                          applicationDays: Number(value(d, "applicationDays")),
                        },
                      },
                    });
                    await refresh();
                  })}
                >
                  <h2>Website reviews and retention periods</h2>
                  <p>
                    Tick a box when that review is finished. This does not
                    approve a policy or a service provider; do that in Privacy
                    governance.
                  </p>
                  {Object.entries(settings.legal).map(([key, v]) => (
                    <label className="check" key={key}>
                      <input name={key} type="checkbox" defaultChecked={v} />
                      {humanize(key)}
                    </label>
                  ))}
                  <Field
                    label="Closed enquiry retention (days)"
                    name="enquiryDays"
                    type="number"
                    defaultValue={String(settings.retention.enquiryDays)}
                  />
                  <Field
                    label="Application retention (days)"
                    name="applicationDays"
                    type="number"
                    defaultValue={String(settings.retention.applicationDays)}
                  />
                  <p>
                    The retention periods are for reference. They do not delete
                    anything on their own.
                  </p>
                  <p>
                    Only tick a box after a real legal review, when the approved
                    text is in place. Putting the website online is a separate
                    step.
                  </p>
                  <button className="button" disabled={busy || unsaved.pending}>
                    Save reviewed settings
                  </button>
                </form>
                <div className="admin-card">
                  <h2>Personal data export</h2>
                  <p>Download the business records as one file. It contains personal data, so store it safely.</p>
                  <button
                    onClick={() =>
                      void perform(async () => {
                        const r = await api.GET("/api/v1/admin/export");
                        const url = URL.createObjectURL(
                          new Blob([JSON.stringify(r.data, null, 2)], {
                            type: "application/json",
                          }),
                        );
                        const a = window.document.createElement("a");
                        a.href = url;
                        a.download = "onesa-business-data.json";
                        a.hidden = true;
                        window.document.body.append(a);
                        a.click();
                        window.setTimeout(() => {
                          a.remove();
                          URL.revokeObjectURL(url);
                        }, 1000);
                      }, "Exported securely")
                    }
                  >
                    Export business records
                  </button>
                </div>
              </div>
            )}
            {managedLogin && tab === "Security" && (
              <div className="admin-card admin-exit-card">
                <p>Your password, authenticator and sign-in sessions are managed by Onesa Identity.</p>
                {identityAdmin
                  ? <a className="button" href={new URL("/account", identityAdmin).href}>Manage credentials and MFA in Onesa Identity</a>
                  : <p>The link to Onesa Identity is not set up here yet. Open your Onesa account directly to change them.</p>}
              </div>
            )}
            {!managedLogin && tab === "Security" && (
              <div className="admin-grid">
                <form
                  data-workspace-draft
                  className="admin-card"
                  onSubmit={submitted(async (d) => {
                    if (value(d, "newPassword") !== value(d, "confirmPassword"))
                      throw new Error("New passwords must match");
                    await api.POST("/api/v1/auth/password/change", {
                      body: {
                        password: value(d, "newPassword"),
                        stepUp: {
                          password: value(d, "stepUpPassword"),
                          code: value(d, "stepUpCode"),
                        },
                      },
                    });
                    setUser(null);
                    window.location.replace(managedLogin ? "/en" : "/account?next=/admin");
                    setCsrf(undefined);
                    setRecovery([]);
                  })}
                >
                  <h2>Change your password</h2>
                  <p>
                    Use at least 14 characters. All sessions will be signed out.
                    MFA stays enabled. Use a fresh authenticator code or an
                    unused recovery code.
                  </p>
                  <Field
                    label="Your current password"
                    name="stepUpPassword"
                    type="password"
                    required
                  />
                  <Field
                    label="Fresh authenticator or unused recovery code"
                    name="stepUpCode"
                    required
                  />
                  <Field
                    label="New password"
                    name="newPassword"
                    type="password"
                    required
                  />
                  <Field
                    label="Confirm new password"
                    name="confirmPassword"
                    type="password"
                    required
                  />
                  <button className="button" disabled={busy || unsaved.pending}>
                    Change password and sign out
                  </button>
                </form>
                <div className="admin-card">
                  <h2>Session controls</h2>
                  <p>
                    Renew your session to stay signed in while you work. Revoke
                    all sessions to sign out on every device, for example after
                    losing one.
                  </p>
                  <div className="admin-actions">
                    <button
                      onClick={() =>
                        void perform(async () => {
                          const r = await api.POST("/api/v1/auth/renew", {
                            body: {},
                          });
                          setCsrf(r.data!.csrf);
                        }, "Session renewed")
                      }
                    >
                      Renew this session
                    </button>
                    <button
                      onClick={() =>
                        void perform(async () => {
                          await api.POST("/api/v1/auth/revoke", { body: {} });
                          setUser(null);
                          window.location.replace(managedLogin ? "/en" : "/account?next=/admin");
                          setCsrf(undefined);
                        }, "All sessions revoked")
                      }
                    >
                      Revoke all my sessions
                    </button>
                  </div>
                </div>
                <div className="admin-card">
                  <h2>Replace recovery codes</h2>
                  <form
                    data-workspace-draft
                    onSubmit={submitted(async (d) => {
                      const r = await api.POST("/api/v1/auth/mfa/recovery", {
                        body: {
                          password: value(d, "password"),
                          code: value(d, "code"),
                        },
                      });
                      setRecovery(r.data!.recoveryCodes);
                    })}
                  >
                    <Field
                      label="Password"
                      name="password"
                      type="password"
                      required
                    />
                    <Field
                      label="Fresh authenticator code"
                      name="code"
                      required
                    />
                    <button className="button" disabled={busy || unsaved.pending}>
                      Generate new recovery codes
                    </button>
                  </form>
                  {recovery.length > 0 && (
                    <>
                      <pre>{recovery.join("\n")}</pre>
                      <button onClick={() => setRecovery([])}>
                        Codes saved securely
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </fieldset>
        </main>
      </div>
    </div></WorkspaceDraftContext.Provider>
  );
}
