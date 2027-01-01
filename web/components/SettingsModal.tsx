"use client";

import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  BarChart3,
  Bell,
  CheckCircle2,
  CreditCard,
  Crown,
  Database,
  Download,
  Gauge,
  HardDrive,
  Info,
  LogIn,
  LogOut,
  Pencil,
  RefreshCw,
  Send,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  User,
  UserPlus,
  X,
  type LucideIcon,
} from "lucide-react";
import type { UsageSnapshot } from "@/lib/ai/usage";
import { HISTORY_STORAGE_KEY } from "@/lib/history";
import {
  browserNotificationPermission,
  browserNotificationsSupported,
  clearNotificationPrefs,
  clearProfile,
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_PROFILE,
  loadNotificationPrefs,
  loadProfile,
  NOTIFICATION_STORAGE_KEY,
  PROFILE_STORAGE_KEY,
  requestBrowserNotificationPermission,
  saveNotificationPrefs,
  saveProfile,
  sendTestBrowserNotification,
  type LocalProfile,
  type NotificationPrefs,
  type SettingsTab,
} from "@/lib/settings";

interface SettingsModalProps {
  initialTab: SettingsTab;
  onClose: () => void;
  onClearHistory: () => void;
  historyCount: number;
}

const TABS: { id: SettingsTab; label: string; icon: LucideIcon; hint: string }[] = [
  { id: "profile", label: "Profile", icon: User, hint: "Login, signup, logout and local profile" },
  { id: "subscription", label: "Subscription", icon: Crown, hint: "Current plan and included features" },
  { id: "usage", label: "Usage & Billing", icon: BarChart3, hint: "Live AI usage and billing status" },
  { id: "notifications", label: "Notifications", icon: Bell, hint: "Toast and browser notification preferences" },
  { id: "storage", label: "Device storage", icon: HardDrive, hint: "Local browser storage and cleanup" },
];

export default function SettingsModal({
  initialTab,
  onClose,
  onClearHistory,
  historyCount,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <button
        type="button"
        aria-label="Close settings"
        tabIndex={-1}
        className="absolute inset-0 cursor-default"
        onClick={onClose}
      />
      <div className="surface-panel border-hairline relative z-10 flex max-h-[90vh] w-full max-w-[820px] flex-col overflow-hidden rounded-[8px] border shadow-2xl">
        <div className="border-hairline flex items-center justify-between gap-3 border-b px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px]"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
            >
              <SettingsIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-primary text-[13px] font-semibold">Settings</div>
              <div className="text-muted truncate text-[10.5px]">
                Profile, plan, usage and local browser data
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            title="Close settings"
            className="btn-flat flex h-7 w-7 shrink-0 items-center justify-center"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav
            aria-label="Settings sections"
            className="surface-subtle border-hairline flex shrink-0 gap-1 overflow-x-auto border-b p-2 sm:w-[184px] sm:flex-col sm:overflow-y-auto sm:border-b-0 sm:border-r"
          >
            {TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={active ? "page" : undefined}
                  title={item.hint}
                  className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[4px] border px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors ${
                    active
                      ? "btn-active"
                      : "text-secondary hover:bg-[var(--bg-hover)] hover:text-primary border-transparent"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            {tab === "profile" && <ProfileSection />}
            {tab === "subscription" && <SubscriptionSection />}
            {tab === "usage" && <UsageBillingSection />}
            {tab === "notifications" && <NotificationsSection />}
            {tab === "storage" && (
              <DeviceStorageSection
                historyCount={historyCount}
                onClearHistory={onClearHistory}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared primitives                                                           */
/* -------------------------------------------------------------------------- */

function SectionHeading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 className="text-primary text-[14px] font-semibold">{title}</h2>
        <p className="text-muted mt-0.5 text-[11px] leading-relaxed">{description}</p>
      </div>
      {action}
    </div>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`surface-panel border-hairline rounded-[6px] border p-3.5 ${className}`}>
      {children}
    </div>
  );
}

function StatusBadge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "accent" | "ok" | "warn";
  children: ReactNode;
}) {
  const style =
    tone === "accent"
      ? { borderColor: "var(--accent-border)", backgroundColor: "var(--accent-soft)", color: "var(--accent)" }
      : tone === "ok"
        ? { borderColor: "var(--border)", backgroundColor: "var(--bg-subtle)", color: "var(--ink-secondary)" }
        : tone === "warn"
          ? { borderColor: "var(--hotspot-border)", backgroundColor: "var(--hotspot-bg)", color: "var(--hotspot-ink)" }
          : { borderColor: "var(--border)", backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" };
  return (
    <span
      className="font-mono-num inline-flex items-center rounded-[3px] border px-1.5 py-[1px] text-[9.5px] font-semibold"
      style={style}
    >
      {children}
    </span>
  );
}

function PrimaryButton({
  children,
  onClick,
  type = "button",
  disabled,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`btn-primary flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium ${className}`}
    >
      {children}
    </button>
  );
}

function SecondaryButton({
  children,
  onClick,
  type = "button",
  disabled,
  title,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`btn-flat flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium ${className}`}
    >
      {children}
    </button>
  );
}

function Notice({ children, tone = "ok" }: { children: ReactNode; tone?: "ok" | "warn" }) {
  const color = tone === "warn" ? "var(--hotspot-ink)" : "var(--ink-secondary)";
  return (
    <div className="flex items-start gap-1.5 text-[11px] leading-relaxed" style={{ color }}>
      {tone === "warn" ? (
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      ) : (
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      )}
      <span>{children}</span>
    </div>
  );
}

const inputClass =
  "surface-panel border-hairline text-primary mt-1 w-full rounded-[4px] border px-2.5 py-1.5 text-[12px] outline-none focus:border-[var(--accent)]";

/* -------------------------------------------------------------------------- */
/* Profile                                                                     */
/* -------------------------------------------------------------------------- */

type ProfileFormMode = "login" | "signup" | "edit";

function ProfileSection() {
  const [profile, setProfile] = useState<LocalProfile>(() => loadProfile());
  const [formMode, setFormMode] = useState<ProfileFormMode | null>(null);
  const [name, setName] = useState(profile.name);
  const [email, setEmail] = useState(profile.email);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const initials = useMemo(() => {
    const parts = profile.name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "";
    return parts
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("");
  }, [profile.name]);

  const hasSavedDetails = Boolean(profile.name || profile.email);

  const openForm = (mode: ProfileFormMode) => {
    setName(mode === "signup" ? "" : profile.name);
    setEmail(mode === "signup" ? "" : profile.email);
    setConfirmEmail("");
    setFormError(null);
    setNotice(null);
    setFormMode(mode);
  };

  const closeForm = () => {
    setFormMode(null);
    setConfirmEmail("");
    setFormError(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!formMode) return;
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    if (cleanName.length < 2) {
      setFormError("Enter a display name with at least 2 characters.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError("Enter a valid email address.");
      return;
    }
    if (formMode === "signup" && confirmEmail.trim().toLowerCase() !== cleanEmail.toLowerCase()) {
      setFormError("Email addresses do not match.");
      return;
    }
    const wasSignedIn = profile.signedIn;
    const next: LocalProfile = {
      signedIn: true,
      name: cleanName.slice(0, 80),
      email: cleanEmail.slice(0, 120),
      signedInAt: wasSignedIn ? profile.signedInAt ?? Date.now() : Date.now(),
    };
    setProfile(next);
    saveProfile(next);
    const completedMode = formMode;
    closeForm();
    setNotice(
      completedMode === "edit"
        ? "Profile details updated on this browser."
        : completedMode === "signup"
          ? "Account created on this browser. No server account, password, or email verification was created."
          : "Logged in with a browser-local profile. No server account was created.",
    );
  };

  const logout = () => {
    const next: LocalProfile = { ...profile, signedIn: false };
    setProfile(next);
    saveProfile(next);
    closeForm();
    setNotice("Logged out. Your saved name and email stay on this browser until removed.");
  };

  const removeLocalProfile = () => {
    clearProfile();
    setProfile({ ...DEFAULT_PROFILE });
    setName("");
    setEmail("");
    closeForm();
    setNotice("Local profile data removed from this browser.");
  };

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Profile"
        description="Login, signup, logout and profile details for this workbench."
      />

      <div className="surface-subtle border-hairline rounded-[6px] border p-3.5">
        <div className="flex items-center gap-3">
          <div
            className="font-mono-num flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold"
            style={
              profile.signedIn
                ? { backgroundColor: "var(--accent)", color: "#ffffff" }
                : { backgroundColor: "var(--bg-panel)", color: "var(--ink-muted)", border: "1px solid var(--border)" }
            }
          >
            {profile.signedIn && initials ? initials : <User className="h-5 w-5" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-primary truncate text-[13px] font-semibold">
                {profile.signedIn ? profile.name || "Local user" : "Not logged in"}
              </span>
              <StatusBadge tone={profile.signedIn ? "accent" : "neutral"}>
                {profile.signedIn ? "LOCAL PROFILE" : "GUEST"}
              </StatusBadge>
            </div>
            <div className="text-muted mt-0.5 truncate text-[11px]">
              {profile.signedIn
                ? profile.email || "No email saved"
                : "Log in or sign up to personalise this browser workbench."}
            </div>
            {profile.signedIn && profile.signedInAt && (
              <div className="font-mono-num text-muted mt-0.5 text-[10px]">
                Signed in {new Date(profile.signedInAt).toLocaleString()}
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {!profile.signedIn ? (
            <>
              <PrimaryButton onClick={() => openForm("login")}>
                <LogIn className="h-3.5 w-3.5" />
                Log in
              </PrimaryButton>
              <SecondaryButton onClick={() => openForm("signup")}>
                <UserPlus className="h-3.5 w-3.5" />
                Sign up
              </SecondaryButton>
            </>
          ) : (
            <>
              <PrimaryButton onClick={() => openForm("edit")}>
                <Pencil className="h-3.5 w-3.5" />
                Edit profile
              </PrimaryButton>
              <SecondaryButton onClick={logout}>
                <LogOut className="h-3.5 w-3.5" />
                Log out
              </SecondaryButton>
            </>
          )}
          {(profile.signedIn || hasSavedDetails) && (
            <button
              type="button"
              onClick={removeLocalProfile}
              className="btn-danger flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove local data
            </button>
          )}
        </div>

        {notice && (
          <div className="mt-3">
            <Notice>{notice}</Notice>
          </div>
        )}

        {formMode && (
          <form
            onSubmit={submit}
            className="surface-panel border-hairline mt-3 space-y-3 rounded-[5px] border p-3"
          >
            <div className="text-primary text-[11.5px] font-semibold">
              {formMode === "edit"
                ? "Edit profile details"
                : formMode === "signup"
                  ? "Sign up for this browser"
                  : "Log in to this browser"}
            </div>
            <label className="text-secondary block text-[11px]">
              Display name
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Research User"
                autoComplete="name"
                maxLength={80}
                className={inputClass}
              />
            </label>
            <label className="text-secondary block text-[11px]">
              Email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.org"
                autoComplete="email"
                maxLength={120}
                className={inputClass}
              />
            </label>
            {formMode === "signup" && (
              <label className="text-secondary block text-[11px]">
                Confirm email
                <input
                  type="email"
                  value={confirmEmail}
                  onChange={(event) => setConfirmEmail(event.target.value)}
                  placeholder="Re-enter your email"
                  autoComplete="off"
                  maxLength={120}
                  className={inputClass}
                />
              </label>
            )}
            {formError && <Notice tone="warn">{formError}</Notice>}
            <div className="flex flex-wrap items-center gap-1.5">
              <PrimaryButton type="submit">
                {formMode === "edit" ? (
                  <Pencil className="h-3.5 w-3.5" />
                ) : formMode === "signup" ? (
                  <UserPlus className="h-3.5 w-3.5" />
                ) : (
                  <LogIn className="h-3.5 w-3.5" />
                )}
                {formMode === "edit" ? "Save changes" : formMode === "signup" ? "Sign up" : "Log in"}
              </PrimaryButton>
              <SecondaryButton onClick={closeForm}>Cancel</SecondaryButton>
            </div>
            {formMode === "signup" ? (
              <p className="text-muted text-[10.5px] leading-relaxed">
                Sign up creates a browser-local profile. Your display name and email are saved
                only in this browser; no server account, password, email verification, or
                recovery is created.
                {hasSavedDetails
                  ? " Signing up replaces the local profile already saved in this browser."
                  : ""}
              </p>
            ) : (
              <p className="text-muted text-[10.5px] leading-relaxed">
                This is a browser-local profile for the current demo. It does not create a
                server account, password, or verified identity.
              </p>
            )}
          </form>
        )}
      </div>

      <Card>
        <div className="text-primary text-[12px] font-semibold">Other profile options</div>
        <ul className="text-secondary mt-2 space-y-2 text-[11px] leading-relaxed">
          <li className="flex items-start gap-2">
            <ShieldCheck className="text-muted mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <span className="text-primary font-medium">Private by default:</span> profile
              details are stored only in this browser&apos;s local storage. No password is
              collected or sent to the server.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <Info className="text-muted mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <span className="text-primary font-medium">Guest access:</span> you can keep using
              the full workbench without logging in or signing up. Both only personalise the
              local profile display.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <LogOut className="text-muted mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <span className="text-primary font-medium">Log out anytime:</span> logging out
              stops the local signed-in state without affecting your saved conversations.
            </span>
          </li>
        </ul>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Subscription                                                                */
/* -------------------------------------------------------------------------- */

const PLAN_FEATURES = [
  "AI research agent with live database tools",
  "UniProt, RCSB PDB, AlphaFold DB, InterPro and NCBI Gene lookups",
  "Two interactive 3D viewports with PyMOL ray-traced renders",
  "In-silico molecule editing with Stage 1 / Stage 2 comparison",
  "Browser-local conversation history and saved workspaces",
];

function SubscriptionSection() {
  return (
    <div className="space-y-4">
      <SectionHeading
        title="Subscription"
        description="Current plan and what is included in this deployment."
      />

      <div
        className="rounded-[6px] border p-3.5"
        style={{ borderColor: "var(--accent-border)", backgroundColor: "var(--accent-soft)" }}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Crown className="h-4 w-4" style={{ color: "var(--accent)" }} />
              <span className="text-primary text-[13px] font-semibold">Community · Free</span>
              <StatusBadge tone="accent">ACTIVE</StatusBadge>
            </div>
            <p className="text-secondary mt-1 text-[11px] leading-relaxed">
              This deployment runs on free/open-source and developer tiers. No paid
              subscription is attached to this browser profile.
            </p>
          </div>
        </div>
        <div className="font-mono-num text-muted mt-3 grid gap-2 text-[10.5px] sm:grid-cols-2">
          <div>
            <span className="text-muted">Plan:</span>{" "}
            <span className="text-secondary">Community / self-hosted demo</span>
          </div>
          <div>
            <span className="text-muted">Renewal:</span>{" "}
            <span className="text-secondary">None (free tier)</span>
          </div>
          <div>
            <span className="text-muted">Payment method:</span>{" "}
            <span className="text-secondary">Not configured</span>
          </div>
          <div>
            <span className="text-muted">Invoices:</span>{" "}
            <span className="text-secondary">Not applicable</span>
          </div>
        </div>
      </div>

      <Card>
        <div className="text-primary text-[12px] font-semibold">Included in this plan</div>
        <ul className="mt-2 space-y-2">
          {PLAN_FEATURES.map((feature) => (
            <li key={feature} className="text-secondary flex items-start gap-2 text-[11px] leading-relaxed">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "var(--ok-dot)" }} />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <div className="flex items-start gap-2">
          <CreditCard className="text-muted mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="text-primary text-[12px] font-semibold">No paid upgrade required</div>
            <p className="text-secondary mt-0.5 text-[11px] leading-relaxed">
              This app does not process payments, create paid plans, or store card details. AI
              provider limits and quotas are managed by the server environment, not by a
              customer subscription here. Provider availability is visible under Usage &amp;
              Billing.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Usage & Billing                                                             */
/* -------------------------------------------------------------------------- */

interface UsageResponse extends UsageSnapshot {
  config: {
    providerOrder: string[];
    providers: {
      id: string;
      label: string;
      configured: boolean;
      model: string;
      keyEnv?: string;
      modelEnv?: string;
    }[];
    rateLimit: { perMinute: number; scope: string };
    databaseCache: { ttlSeconds: number; maxEntries: number };
  };
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(Number.isFinite(value) ? value : 0);
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function UsageBillingSection() {
  const [data, setData] = useState<UsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/usage", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Usage endpoint returned ${response.status}`);
        return (await response.json()) as UsageResponse;
      })
      .then((json) => {
        if (cancelled) return;
        setData(json);
        setLoading(false);
      })
      .catch((requestError: unknown) => {
        if (cancelled) return;
        setError(
          requestError instanceof Error ? requestError.message : "Could not load server usage.",
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const refreshUsage = () => {
    setLoading(true);
    setError(null);
    setRefreshKey((value) => value + 1);
  };

  const totals = data?.totals;
  const successRate =
    totals && totals.attempts > 0
      ? `${Math.round((totals.successes / totals.attempts) * 100)}%`
      : "—";

  const providerRows = useMemo(() => {
    if (!data) return [];
    const configured = data.config.providers.map((provider) => ({
      id: provider.id,
      label: provider.label,
      model: provider.model,
      configured: provider.configured,
      stats: data.providers[provider.id],
    }));
    const extras = Object.entries(data.providers)
      .filter(([id]) => !data.config.providers.some((provider) => provider.id === id))
      .map(([id, stats]) => ({
        id,
        label: id,
        model: "—",
        configured: false,
        stats,
      }));
    return [...configured, ...extras];
  }, [data]);

  const recentCalls = data ? [...data.recent].reverse().slice(0, 6) : [];

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Usage & Billing"
        description="Live counters for this server process and the current billing state. Counters reset when the server restarts."
        action={
          <SecondaryButton
            onClick={refreshUsage}
            disabled={loading}
            title="Refresh usage counters"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </SecondaryButton>
        }
      />

      {error && (
        <div className="surface-panel border-hairline rounded-[6px] border p-3">
          <Notice tone="warn">{error}</Notice>
        </div>
      )}

      {loading && !data && (
        <Card>
          <div className="text-muted text-[11.5px]">Loading server usage…</div>
        </Card>
      )}

      {data && totals && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MetricCard label="AI requests" value={formatNumber(totals.attempts)} hint="Provider attempts" />
            <MetricCard label="Success rate" value={successRate} hint={`${formatNumber(totals.successes)} ok · ${formatNumber(totals.failures)} failed`} />
            <MetricCard label="Total tokens" value={formatNumber(totals.totalTokens)} hint={`${formatNumber(totals.promptTokens)} prompt · ${formatNumber(totals.completionTokens)} output`} />
            <MetricCard label="Fallbacks" value={formatNumber(totals.fallbacks)} hint={`${formatNumber(totals.fallbackAttempts)} fallback attempts`} />
          </div>

          <Card>
            <div className="flex items-start gap-2.5">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px]"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
              >
                <CreditCard className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-primary text-[12px] font-semibold">Billing</span>
                  <StatusBadge tone="neutral">NO PAID BILLING</StatusBadge>
                </div>
                <p className="text-secondary mt-1 text-[11px] leading-relaxed">
                  No payment method, invoice, or paid subscription is configured for this app.
                  Server providers use free/developer tiers from the deployment environment.
                  Counters below are operational usage only and are not a bill.
                </p>
              </div>
            </div>
          </Card>

          <Card>
            <div className="flex items-center gap-2">
              <Activity className="text-muted h-3.5 w-3.5" />
              <span className="text-primary text-[12px] font-semibold">Server limits &amp; cache</span>
            </div>
            <div className="font-mono-num text-secondary mt-2.5 grid grid-cols-2 gap-2 text-[10.5px]">
              <div>
                <div className="text-muted">Rate limit</div>
                <div>{formatNumber(data.config.rateLimit.perMinute)} req / min</div>
              </div>
              <div>
                <div className="text-muted">Server uptime</div>
                <div>{formatDuration(data.uptimeSeconds)}</div>
              </div>
              <div>
                <div className="text-muted">Database cache TTL</div>
                <div>{formatNumber(data.config.databaseCache.ttlSeconds)} s</div>
              </div>
              <div>
                <div className="text-muted">Database cache</div>
                <div>
                  {formatNumber(data.cache.hits)} hits · {formatNumber(data.cache.misses)} misses ·{" "}
                  {formatNumber(data.cache.entries)} entries
                </div>
              </div>
            </div>
            <p className="text-muted mt-2 text-[10px] leading-relaxed">
              Rate limit scope: {data.config.rateLimit.scope}.
            </p>
          </Card>

          <Card>
            <div className="flex items-center gap-2">
              <Database className="text-muted h-3.5 w-3.5" />
              <span className="text-primary text-[12px] font-semibold">AI providers</span>
              <span className="font-mono-num text-muted ml-auto text-[10px]">
                order: {data.config.providerOrder.join(" → ") || "—"}
              </span>
            </div>
            <div className="mt-2.5 space-y-1.5">
              {providerRows.map((provider) => {
                const stats = provider.stats;
                return (
                  <div
                    key={provider.id}
                    className="surface-subtle border-hairline flex flex-wrap items-center justify-between gap-2 rounded-[5px] border px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-primary truncate text-[11.5px] font-semibold">
                          {provider.label}
                        </span>
                        <StatusBadge tone={provider.configured ? "accent" : "neutral"}>
                          {provider.configured ? "CONFIGURED" : "NOT CONFIGURED"}
                        </StatusBadge>
                      </div>
                      <div className="font-mono-num text-muted truncate text-[10px]" title={provider.model}>
                        {provider.model}
                      </div>
                    </div>
                    <div className="font-mono-num text-secondary text-right text-[10px]">
                      {stats
                        ? `${formatNumber(stats.successes)}/${formatNumber(stats.attempts)} ok · ${formatNumber(stats.totalTokens)} tokens`
                        : "No calls yet"}
                      {stats?.failures ? (
                        <div style={{ color: "var(--hotspot-ink)" }}>
                          {formatNumber(stats.failures)} failed
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card>
            <div className="flex items-center gap-2">
              <Gauge className="text-muted h-3.5 w-3.5" />
              <span className="text-primary text-[12px] font-semibold">Recent provider calls</span>
            </div>
            {recentCalls.length === 0 ? (
              <p className="text-muted mt-2 text-[11px]">No AI provider calls recorded yet.</p>
            ) : (
              <div className="mt-2 space-y-1">
                {recentCalls.map((call, index) => (
                  <div
                    key={`${call.at}-${index}`}
                    className="font-mono-num text-secondary flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] py-1 text-[10px] last:border-b-0"
                  >
                    <span className="truncate">
                      {call.provider} · {call.model}
                    </span>
                    <span className="text-muted flex items-center gap-2">
                      <span>{call.latencyMs} ms</span>
                      <span style={{ color: call.ok ? "var(--ok-dot)" : "var(--hotspot-ink)" }}>
                        {call.ok ? "ok" : call.kind ?? "error"}
                      </span>
                      <span>{new Date(call.at).toLocaleTimeString()}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function MetricCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="surface-subtle border-hairline rounded-[6px] border p-3">
      <div className="text-muted text-[10px] font-semibold uppercase tracking-wider">{label}</div>
      <div className="font-mono-num text-primary mt-1 text-[18px] font-semibold leading-tight">
        {value}
      </div>
      <div className="text-muted mt-0.5 text-[10px] leading-snug">{hint}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Notifications                                                               */
/* -------------------------------------------------------------------------- */

function permissionLabel(permission: NotificationPermission | "unsupported"): string {
  switch (permission) {
    case "granted":
      return "Allowed";
    case "denied":
      return "Blocked";
    case "default":
      return "Not asked yet";
    default:
      return "Unsupported";
  }
}

function NotificationsSection() {
  const [prefs, setPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(() =>
    browserNotificationPermission(),
  );
  const [notice, setNotice] = useState<string | null>(null);

  const persist = (next: NotificationPrefs) => {
    setPrefs(next);
    saveNotificationPrefs(next);
  };

  const toggleInApp = () => {
    const next = { ...prefs, inApp: !prefs.inApp };
    persist(next);
    setNotice(next.inApp ? "In-app toast notifications enabled." : "In-app toast notifications turned off.");
  };

  const toggleBrowser = async () => {
    if (prefs.browser) {
      persist({ ...prefs, browser: false });
      setNotice("Browser notifications disabled.");
      return;
    }
    if (!browserNotificationsSupported()) {
      setNotice("This browser does not support Notification API.");
      return;
    }
    const result = await requestBrowserNotificationPermission();
    setPermission(browserNotificationPermission());
    if (result === "granted") {
      persist({ ...prefs, browser: true });
      setNotice("Browser notifications enabled for finished replies (when this tab is in the background).");
    } else if (result === "denied") {
      persist({ ...prefs, browser: false });
      setNotice("Browser notifications are blocked. Allow notifications for this site in your browser settings, then try again.");
    } else {
      persist({ ...prefs, browser: false });
      setNotice("Notification permission was dismissed. Turn the toggle on again to retry.");
    }
  };

  const sendTest = () => {
    if (!browserNotificationsSupported()) {
      setNotice("This browser does not support Notification API.");
      return;
    }
    if (browserNotificationPermission() !== "granted") {
      setPermission(browserNotificationPermission());
      setNotice("Allow browser notifications first, then send a test.");
      return;
    }
    const ok = sendTestBrowserNotification();
    setPermission(browserNotificationPermission());
    setNotice(ok ? "Test browser notification sent." : "Could not send the test notification.");
  };

  const resetDefaults = () => {
    persist({ ...DEFAULT_NOTIFICATION_PREFS });
    setNotice("Notification preferences reset to defaults.");
  };

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Notifications"
        description="Choose how the workbench tells you when a reply or edit is ready."
      />

      <Card>
        <div className="space-y-3">
          <ToggleRow
            id="notify-inapp"
            checked={prefs.inApp}
            onChange={toggleInApp}
            title="In-app toasts"
            description="Show short confirmation messages inside the workbench (new session, render ready, copied data, and similar actions)."
          />
          <div className="border-hairline border-t" />
          <ToggleRow
            id="notify-browser"
            checked={prefs.browser}
            onChange={() => void toggleBrowser()}
            title="Browser notifications"
            description="Send a browser notification when an AI reply finishes while this tab is hidden."
            badge={
              <StatusBadge tone={permission === "granted" ? "accent" : permission === "denied" ? "warn" : "neutral"}>
                {permissionLabel(permission).toUpperCase()}
              </StatusBadge>
            }
          />
          {prefs.browser && (
            <div className="flex flex-wrap items-center gap-1.5 pl-0 sm:pl-6">
              <SecondaryButton onClick={sendTest} disabled={permission !== "granted"}>
                <Send className="h-3 w-3" />
                Send test notification
              </SecondaryButton>
              <span className="text-muted text-[10px]">
                Permission: {permissionLabel(permission)}
              </span>
            </div>
          )}
        </div>
        {notice && (
          <div className="mt-3">
            <Notice>{notice}</Notice>
          </div>
        )}
      </Card>

      <Card>
        <div className="flex items-start gap-2">
          <Bell className="text-muted mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-primary text-[12px] font-semibold">Email notifications</span>
              <StatusBadge tone="neutral">NOT CONFIGURED</StatusBadge>
            </div>
            <p className="text-secondary mt-1 text-[11px] leading-relaxed">
              Email delivery needs server accounts and an email provider, which this deployment
              does not have. No email address or newsletter subscription is stored by the app.
            </p>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted text-[10.5px] leading-relaxed">
          Notification preferences are saved in this browser only.
        </p>
        <SecondaryButton onClick={resetDefaults}>
          <RefreshCw className="h-3 w-3" />
          Restore defaults
        </SecondaryButton>
      </div>
    </div>
  );
}

function ToggleRow({
  id,
  checked,
  onChange,
  title,
  description,
  badge,
}: {
  id: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  description: string;
  badge?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <label htmlFor={id} className="flex cursor-pointer flex-wrap items-center gap-1.5">
          <span className="text-primary text-[12px] font-semibold">{title}</span>
          {badge}
        </label>
        <p className="text-secondary mt-0.5 text-[11px] leading-relaxed">{description}</p>
      </div>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="accent-checkbox mt-0.5 h-4 w-4 shrink-0 rounded-[2px]"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Device storage                                                              */
/* -------------------------------------------------------------------------- */

interface StorageStats {
  totalBytes: number;
  keyCount: number;
  historyBytes: number;
  settingsBytes: number;
  otherBytes: number;
  conversations: number;
  messages: number;
  renders: number;
  evidence: number;
}

function byteSize(text: string): number {
  try {
    return new Blob([text]).size;
  } catch {
    return text.length * 2;
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function collectStorageStats(): StorageStats {
  const stats: StorageStats = {
    totalBytes: 0,
    keyCount: 0,
    historyBytes: 0,
    settingsBytes: 0,
    otherBytes: 0,
    conversations: 0,
    messages: 0,
    renders: 0,
    evidence: 0,
  };
  if (typeof window === "undefined") return stats;
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key) continue;
      const value = window.localStorage.getItem(key) ?? "";
      const bytes = byteSize(key + value);
      stats.totalBytes += bytes;
      stats.keyCount += 1;
      if (key === HISTORY_STORAGE_KEY) {
        stats.historyBytes += bytes;
      } else if (key.startsWith("biostructure.") || key.startsWith("bioagent.")) {
        stats.settingsBytes += bytes;
      } else {
        stats.otherBytes += bytes;
      }
    }
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      const list: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === "object" &&
            Array.isArray((parsed as { conversations?: unknown }).conversations)
          ? (parsed as { conversations: unknown[] }).conversations
          : [];
      stats.conversations = list.length;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const record = item as {
          messages?: unknown;
          renders?: unknown;
          evidence?: unknown;
        };
        if (Array.isArray(record.messages)) stats.messages += record.messages.length;
        if (Array.isArray(record.renders)) stats.renders += record.renders.length;
        if (Array.isArray(record.evidence)) stats.evidence += record.evidence.length;
      }
    }
  } catch {
    /* storage may be blocked */
  }
  return stats;
}

function DeviceStorageSection({
  historyCount,
  onClearHistory,
}: {
  historyCount: number;
  onClearHistory: () => void;
}) {
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  // Re-read on each render so history changes and manual refreshes are reflected.
  const stats = collectStorageStats();

  useEffect(() => {
    let cancelled = false;
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((estimate) => {
          if (cancelled) return;
          if (typeof estimate.usage === "number" && typeof estimate.quota === "number") {
            setQuota({ usage: estimate.usage, quota: estimate.quota });
          }
        })
        .catch(() => {
          if (!cancelled) setQuota(null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const percent =
    quota && quota.quota > 0 ? Math.min(100, Math.max(0, (quota.usage / quota.quota) * 100)) : null;

  const exportLocalData = () => {
    try {
      const data: Record<string, unknown> = {};
      for (let index = 0; index < window.localStorage.length; index += 1) {
        const key = window.localStorage.key(index);
        if (!key || (!key.startsWith("biostructure.") && !key.startsWith("bioagent."))) {
          continue;
        }
        const value = window.localStorage.getItem(key) ?? "";
        try {
          data[key] = JSON.parse(value);
        } catch {
          data[key] = value;
        }
      }
      const blob = new Blob(
        [JSON.stringify({ exportedAt: new Date().toISOString(), data }, null, 2)],
        { type: "application/json" },
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "biostructure-local-data.json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setNotice("Local workbench data exported as JSON.");
    } catch {
      setNotice("Could not export local data in this browser.");
    }
  };

  const clearHistory = () => {
    onClearHistory();
    setConfirmClear(false);
    setNotice("Conversation history cleared from this browser.");
    setRefreshKey((value) => value + 1);
  };

  const resetSettings = () => {
    clearProfile();
    clearNotificationPrefs();
    setConfirmReset(false);
    setNotice("Local profile and notification preferences reset. Conversation history was not changed.");
    setRefreshKey((value) => value + 1);
  };

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Device storage"
        description="What this workbench keeps in your browser and how much space it uses."
        action={
          <SecondaryButton
            onClick={() => {
              setRefreshKey((value) => value + 1);
              setNotice(null);
            }}
            title="Re-measure browser storage"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </SecondaryButton>
        }
      />

      <div className="grid grid-cols-2 gap-2">
        <MetricCard
          label="Conversations"
          value={String(Math.max(historyCount, stats.conversations))}
          hint={`${formatNumber(stats.messages)} messages · ${formatBytes(stats.historyBytes)}`}
        />
        <MetricCard
          label="Local storage"
          value={formatBytes(stats.totalBytes)}
          hint={`${formatNumber(stats.keyCount)} keys in this browser`}
        />
      </div>

      <Card>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="text-muted h-3.5 w-3.5" />
            <span className="text-primary text-[12px] font-semibold">Storage breakdown</span>
          </div>
          {quota && (
            <span className="font-mono-num text-muted text-[10px]">
              origin quota {formatBytes(quota.usage)} / {formatBytes(quota.quota)}
            </span>
          )}
        </div>
        <div className="mt-2.5 space-y-1.5">
          <StorageRow label="Conversation history" value={formatBytes(stats.historyBytes)} hint="Saved chats, renders, evidence and viewport state" />
          <StorageRow label="Profile & settings" value={formatBytes(stats.settingsBytes)} hint="Local profile, notification prefs, theme and model choice" />
          <StorageRow label="Other browser keys" value={formatBytes(stats.otherBytes)} hint="Other data stored by this site" />
        </div>
        {percent !== null && quota && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-muted">Browser storage quota used (all origin data)</span>
              <span className="font-mono-num text-secondary">{percent.toFixed(1)}%</span>
            </div>
            <div
              className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--bg-hover)" }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(1, percent)}%`,
                  backgroundColor: percent > 90 ? "var(--down-dot)" : "var(--accent)",
                }}
              />
            </div>
          </div>
        )}
        {!quota && (
          <p className="text-muted mt-2 text-[10px] leading-relaxed">
            This browser did not expose an origin storage quota estimate.
          </p>
        )}
        <div className="font-mono-num text-muted mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
          <span>Saved renders: {formatNumber(stats.renders)}</span>
          <span>Evidence records: {formatNumber(stats.evidence)}</span>
          <span>History limit: 40 conversations</span>
        </div>
      </Card>

      {notice && (
        <Card>
          <Notice>{notice}</Notice>
        </Card>
      )}

      <Card>
        <div className="text-primary text-[12px] font-semibold">Manage local data</div>
        <p className="text-secondary mt-1 text-[11px] leading-relaxed">
          Conversation history stays on this device only. Clearing it removes saved chats and
          embedded renders/evidence permanently from this browser.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <SecondaryButton onClick={exportLocalData}>
            <Download className="h-3.5 w-3.5" />
            Export local data
          </SecondaryButton>
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={historyCount === 0}
              className="btn-danger flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear conversation history
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={clearHistory}
                className="btn-danger flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Confirm clear ({historyCount})
              </button>
              <SecondaryButton onClick={() => setConfirmClear(false)}>Cancel</SecondaryButton>
            </>
          )}
        </div>
        <div className="border-hairline mt-3 border-t pt-3">
          {!confirmReset ? (
            <SecondaryButton onClick={() => setConfirmReset(true)}>
              <RefreshCw className="h-3.5 w-3.5" />
              Reset profile &amp; notification settings
            </SecondaryButton>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={resetSettings}
                className="btn-danger flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold"
              >
                Confirm reset settings
              </button>
              <SecondaryButton onClick={() => setConfirmReset(false)}>Cancel</SecondaryButton>
            </div>
          )}
        </div>
        <p className="text-muted mt-3 flex items-start gap-1.5 text-[10px] leading-relaxed">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Stored under keys such as {PROFILE_STORAGE_KEY}, {NOTIFICATION_STORAGE_KEY} and{" "}
            {HISTORY_STORAGE_KEY}. Clearing browser site data removes everything.
          </span>
        </p>
      </Card>
    </div>
  );
}

function StorageRow({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="surface-subtle border-hairline flex items-center justify-between gap-3 rounded-[5px] border px-2.5 py-2">
      <div className="min-w-0">
        <div className="text-primary text-[11.5px] font-medium">{label}</div>
        <div className="text-muted text-[10px]">{hint}</div>
      </div>
      <span className="font-mono-num text-secondary shrink-0 text-[11px]">{value}</span>
    </div>
  );
}
