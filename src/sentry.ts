// Error reporting loads lazily after the app starts, sends no PII (SDK default), and stays off unless a DSN is configured.
export function initSentry(): void {
  const dsn: string | undefined = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn || ['localhost', '127.0.0.1'].includes(window.location.hostname)) return;
  void import('@sentry/browser').then((Sentry) => {
    Sentry.init({
      dsn,
      tracesSampleRate: 0,
    });
  });
}
