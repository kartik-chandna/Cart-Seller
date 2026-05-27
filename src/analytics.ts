type AnalyticsParams = Record<string, string | number | boolean | null | undefined>;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const measurementId = import.meta.env.VITE_GA_MEASUREMENT_ID ?? "";
const appVersion = import.meta.env.VITE_APP_VERSION ?? "dev";
let errorTrackingInitialized = false;

export const analyticsEnabled = Boolean(measurementId);

const getSessionId = () => {
  if (typeof window === "undefined" || !window.sessionStorage) return "server";
  const key = "gully-cart-observability-session";
  const existing = window.sessionStorage.getItem(key);
  if (existing) return existing;
  const sessionId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  window.sessionStorage.setItem(key, sessionId);
  return sessionId;
};

const getSafePagePath = () => {
  if (typeof window === "undefined") return "";
  return window.location.pathname || "/";
};

const sanitizeParams = (params: AnalyticsParams = {}) =>
  Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== null)
  );

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown error";
  }
};

const getErrorName = (error: unknown) => (error instanceof Error ? error.name : "Error");

export const initAnalytics = () => {
  if (typeof window === "undefined" || !measurementId) return;
  if (window.gtag) {
    window.gtag("config", measurementId, {
      anonymize_ip: true,
      send_page_view: true,
    });
    return;
  }

  window.dataLayer = window.dataLayer ?? [];
  window.gtag = (...args: unknown[]) => {
    window.dataLayer?.push(args);
  };
  window.gtag("js", new Date());
  window.gtag("config", measurementId, {
    anonymize_ip: true,
    send_page_view: true,
  });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);

  window.addEventListener(
    "load",
    () => {
      window.setTimeout(() => {
        const navigation = performance.getEntriesByType("navigation")[0] as
          | PerformanceNavigationTiming
          | undefined;
        if (!navigation) return;
        trackEvent("page_load_timing", {
          load_ms: Math.round(navigation.loadEventEnd),
          dom_content_loaded_ms: Math.round(navigation.domContentLoadedEventEnd),
          transfer_size: Math.round(navigation.transferSize || 0),
        });
      }, 0);
    },
    { once: true }
  );
};

export const trackEvent = (name: string, params: AnalyticsParams = {}) => {
  const cleanParams = sanitizeParams({
    ...params,
    app_version: appVersion,
    page_path: getSafePagePath(),
    session_id: getSessionId(),
  });

  console.info("[Gully Cart analytics]", name, cleanParams);
  if (typeof window !== "undefined" && window.gtag) {
    window.gtag("event", name, cleanParams);
  }
};

export const trackError = (
  source: string,
  error: unknown,
  params: AnalyticsParams = {}
) => {
  const message = getErrorMessage(error).slice(0, 180);
  const name = getErrorName(error).slice(0, 80);

  console.error("[Gully Cart error]", source, error);
  trackEvent("app_exception", {
    fatal: false,
    ...params,
    error_source: source,
    error_name: name,
    error_message: message,
  });
};

export const initErrorTracking = () => {
  if (typeof window === "undefined" || errorTrackingInitialized) return;
  errorTrackingInitialized = true;

  window.addEventListener("error", (event) => {
    trackError("window_error", event.error ?? event.message, {
      error_filename: event.filename?.split("/").pop() ?? "",
      error_line: event.lineno || 0,
      error_column: event.colno || 0,
      fatal: true,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    trackError("unhandled_rejection", event.reason, {
      fatal: true,
    });
  });
};
