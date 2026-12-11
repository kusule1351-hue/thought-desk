/**
 * Canvas is not ready yet: everything about it stays hidden unless a build
 * sets VITE_CANVAS=1. While developing, and in the interface tests, setting
 * `window.__canvasBeta = true` turns it on too (read each time, so it needs no
 * reload). A released build ignores that. The same rule as publish's
 * (publish-flag.ts).
 */
export function canvasAvailable(): boolean {
  if (import.meta.env.VITE_CANVAS === '1') return true;
  return import.meta.env.DEV && (window as unknown as { __canvasBeta?: boolean }).__canvasBeta === true;
}
