// Bridge to the Electron desktop shell (exposed by desktop-app/preload.js).
// Returns null in a normal browser, so callers fall back to the web/API path.
export interface DesktopIpc {
  invoke: (channel: string, args?: unknown) => Promise<any>;
}

export function getDesktopIpc(): DesktopIpc | null {
  if (typeof window === "undefined") return null;
  return ((window as any).amjaadDesktop as DesktopIpc | undefined) ?? null;
}
