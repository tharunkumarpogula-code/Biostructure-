export const PROFILE_STORAGE_KEY = "biostructure.profile.v1";
export const NOTIFICATION_STORAGE_KEY = "biostructure.notifications.v1";

export type SettingsTab =
  | "profile"
  | "subscription"
  | "usage"
  | "notifications"
  | "storage";

export interface LocalProfile {
  signedIn: boolean;
  name: string;
  email: string;
  signedInAt?: number;
}

export interface NotificationPrefs {
  /** Show the workbench's in-app toast messages. */
  inApp: boolean;
  /** Fire a browser notification when an agent reply finishes. */
  browser: boolean;
}

export const DEFAULT_PROFILE: LocalProfile = {
  signedIn: false,
  name: "",
  email: "",
};

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  inApp: true,
  browser: false,
};

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function loadProfile(): LocalProfile {
  const raw = readStorage(PROFILE_STORAGE_KEY);
  if (!raw) return { ...DEFAULT_PROFILE };
  try {
    const parsed = JSON.parse(raw) as Partial<LocalProfile>;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PROFILE };
    return {
      signedIn: Boolean(parsed.signedIn),
      name: typeof parsed.name === "string" ? parsed.name.slice(0, 80) : "",
      email: typeof parsed.email === "string" ? parsed.email.slice(0, 120) : "",
      ...(typeof parsed.signedInAt === "number" && Number.isFinite(parsed.signedInAt)
        ? { signedInAt: parsed.signedInAt }
        : {}),
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveProfile(profile: LocalProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    /* storage may be unavailable or full */
  }
}

export function clearProfile(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PROFILE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function loadNotificationPrefs(): NotificationPrefs {
  const raw = readStorage(NOTIFICATION_STORAGE_KEY);
  if (!raw) return { ...DEFAULT_NOTIFICATION_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_NOTIFICATION_PREFS };
    return {
      inApp:
        typeof parsed.inApp === "boolean"
          ? parsed.inApp
          : DEFAULT_NOTIFICATION_PREFS.inApp,
      browser:
        typeof parsed.browser === "boolean"
          ? parsed.browser
          : DEFAULT_NOTIFICATION_PREFS.browser,
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NOTIFICATION_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

export function clearNotificationPrefs(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(NOTIFICATION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Checked on every toast so settings changes take effect immediately. */
export function areInAppToastsEnabled(): boolean {
  return loadNotificationPrefs().inApp;
}

export function browserNotificationsSupported(): boolean {
  return typeof window !== "undefined" && typeof Notification !== "undefined";
}

export function browserNotificationPermission():
  | NotificationPermission
  | "unsupported" {
  if (!browserNotificationsSupported()) return "unsupported";
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | "unsupported"
> {
  if (!browserNotificationsSupported()) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * Fires a browser notification only when the user opted in, permission is
 * granted, and the page is not currently visible (so we don't double-notify).
 */
export function notifyTurnComplete(): boolean {
  if (!browserNotificationsSupported()) return false;
  if (!loadNotificationPrefs().browser) return false;
  if (Notification.permission !== "granted") return false;
  try {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      return false;
    }
    new Notification("Biostructure", {
      body: "Your research reply is ready in the workbench.",
    });
    return true;
  } catch {
    return false;
  }
}

/** Send a notification regardless of page visibility, for the Settings test button. */
export function sendTestBrowserNotification(): boolean {
  if (!browserNotificationsSupported() || Notification.permission !== "granted") {
    return false;
  }
  try {
    new Notification("Biostructure", {
      body: "Browser notifications are working.",
    });
    return true;
  } catch {
    return false;
  }
}
