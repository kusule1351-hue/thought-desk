/**
 * Share to web is not ready yet: everything about it stays hidden unless a
 * build sets VITE_PUBLISH=1. While developing, and in the interface tests,
 * setting `window.__publishBeta = true` turns it on too (read each time, so it
 * needs no reload). A released build ignores that. The same rule as sync's
 * (sync/flag.ts).
 */
export function publishAvailable(): boolean {
  if (import.meta.env.VITE_PUBLISH === '1') return true;
  return import.meta.env.DEV && (window as unknown as { __publishBeta?: boolean }).__publishBeta === true;
}
