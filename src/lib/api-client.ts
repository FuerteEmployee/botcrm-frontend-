import axios from "axios";
import { toast } from "sonner";
import { getSession, clearSession } from "./auth";
import { switchToLegacyUi, isSwitchingToLegacy } from "./legacy-switch";
import { clientHeaders } from "./client-identity";

declare module "axios" {
  interface AxiosRequestConfig {
    /** Do not raise the plan-upgrade prompt if this request is refused for the plan. */
    quietUpgrade?: boolean;
  }
}

const API_BASE_URL = import.meta.env.VITE_API_URL || "https://gray-crab-756474.hostingersite.com/api";
export const IMAGE_BASE_URL = API_BASE_URL.replace(/\/api$/, "");

// How long the logout toast stays visible.
const LOGOUT_TOAST_DURATION_MS = 5000;
let isHandlingForcedLogout = false;

// Set by lib/client-telemetry at startup. Registered through a setter rather
// than imported directly, because client-telemetry imports apiClient from this
// module — a direct import back would be a cycle evaluated at module load.
type NetworkErrorReporter = (info: {
  message: string;
  requestUrl: string | null;
  statusCode: number | null;
}) => void;

let networkErrorReporter: NetworkErrorReporter | null = null;

export function setNetworkErrorReporter(fn: NetworkErrorReporter) {
  networkErrorReporter = fn;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

// Add a request interceptor to attach the token
apiClient.interceptors.request.use(
  (config) => {
    const session = getSession();
    if (session?.token) {
      config.headers.Authorization = `Bearer ${session.token}`;
    }
    // Which device this is, for the activity log (lib/client-identity.ts).
    for (const [k, v] of Object.entries(clientHeaders())) config.headers[k] = v;

    // A FormData body has to set its own Content-Type.
    //
    // Only the browser knows the multipart boundary it generated, and the
    // instance-level "application/json" above overrides the header axios would
    // otherwise build for it. The server then receives a multipart body
    // labelled as JSON, cannot find a boundary, and parses nothing — which
    // surfaces at the far end as "no file was uploaded", with a file plainly
    // attached in the UI. Dropping the header here lets the browser fill it in.
    if (typeof FormData !== "undefined" && config.data instanceof FormData) {
      const headers = config.headers as unknown as {
        delete?: (name: string) => void;
        [key: string]: unknown;
      };
      if (typeof headers.delete === "function") headers.delete("Content-Type");
      else delete headers["Content-Type"];
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Add a response interceptor to handle 401 and 403 errors
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const hadSession = !!getSession()?.token;
      clearSession();

      // Only react the first time — a single forced-logout event can trigger
      // several in-flight requests to all 401 at once.
      if (typeof window !== "undefined" && hadSession && !isHandlingForcedLogout) {
        isHandlingForcedLogout = true;
        window.setTimeout(() => { isHandlingForcedLogout = false; }, LOGOUT_TOAST_DURATION_MS);

        const code = error.response?.data?.code;
        const message: string = error.response?.data?.message || "";
        let toastMessage = "You were signed out. Please sign in again.";
        let reason: "another_device" | "inactive" | null = null;

        if (code === "another_device") {
          reason = "another_device";
          toastMessage = "You were signed out because your account was signed in on another phone.";
        } else if (
          code === "inactive" || code === "employee_inactive" || code === "account_inactive" ||
          code === "company_inactive" || /inactive|deactivat|switched off/i.test(message)
        ) {
          // Deactivated mid-session (the admin switched the employee off, or
          // the company itself was switched off) while a valid token was held.
          // The message is written for people -- possibly a custom reason the
          // admin set -- so it is shown as-is, here and on the login screen.
          reason = "inactive";
          toastMessage = message || "Your account has been switched off. Please contact your admin.";
        }

        // No forced navigation/reload here — just clear the session and show
        // why. If the user is on a protected route, that route's own auth
        // guard sends them to /login (client-side, no hard refresh) the next
        // time it runs; we don't force it from here.
        if (reason) {
          window.localStorage.setItem("bot_logout_reason", reason);
          if (message) window.localStorage.setItem("bot_logout_message", message);
        }
        // A fixed id: however many requests fail at once, one toast.
        toast.error(toastMessage, { id: "forced-logout", duration: LOGOUT_TOAST_DURATION_MS });
      }
    }

    // A company kept on the previous release: this browser belongs on the
    // classic site. Switch, and keep the request pending so no screen shows an
    // error (or clears the session) in the moment before the page reloads.
    if (error.response?.status === 403 && error.response?.data?.code === "frozen_tenant") {
      void switchToLegacyUi();
      if (isSwitchingToLegacy()) return new Promise(() => {});
    }

    // Handle subscription/module gating 403 errors. A background read the
    // admin did not ask for (the header bell) opts out with `quietUpgrade`:
    // a plan without the notice board would otherwise get an upgrade prompt
    // on every page load.
    if (error.response?.status === 403 && error.response?.data?.requiredUpgrade && !error.config?.quietUpgrade) {
      // Dispatch a custom event so UI components can show upgrade prompts
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("bot-upgrade-required", {
            detail: {
              message: error.response.data.message || "Please upgrade your plan to access this feature.",
            },
          })
        );
      }
    }

    // Record failed API calls so the team can see what employees actually hit.
    // Excluded: 401/403 (expected auth/gating outcomes, not defects) and the
    // telemetry endpoints themselves, which would loop.
    const status = error.response?.status ?? null;
    const url: string = error.config?.url || "";
    if (networkErrorReporter && !url.startsWith("/client/") && status !== 401 && status !== 403) {
      try {
        networkErrorReporter({
          message:
            error.response?.data?.message ||
            error.message ||
            `Request failed${status ? ` with ${status}` : ""}`,
          requestUrl: `${error.config?.method?.toUpperCase() || "GET"} ${url}`,
          statusCode: status,
        });
      } catch {
        /* reporting must never mask the original error */
      }
    }

    return Promise.reject(error);
  }
);

