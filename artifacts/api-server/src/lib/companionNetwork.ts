import http from "http";
import os from "os";
import fs from "fs";
import path from "path";
import { spawn, type ChildProcess } from "child_process";
import type { Express } from "express";
import { db, companySettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger.js";
import { announceTunnelUrl, refreshSignpost } from "./signpost.js";

let boundApp: Express | null = null;
let lanServer: http.Server | null = null;
let lanListeningPort: number | null = null;

let tunnelChild: ChildProcess | null = null;
let tunnelPublicUrl = "";
let tunnelStatus: "stopped" | "starting" | "running" | "error" = "stopped";
let tunnelError = "";
let tunnelInstallInProgress = false;

// The link must come back by itself: after a power cut the PC is often up before the router.
const RESTART_BASE_MS = Number(process.env.LINK_RETRY_BASE_MS) || 10_000;
const RESTART_MAX_MS = 5 * 60_000;
const CHECK_MS = Number(process.env.LINK_CHECK_MS) || 60_000;
const FAILED_CHECKS_BEFORE_RESTART = 3;
let tunnelWanted: { port: number; token: string } | null = null;
let restartTimer: NodeJS.Timeout | null = null;
let restartAttempts = 0;
let checkTimer: NodeJS.Timeout | null = null;
let answeredOnce = false;
let failedChecks = 0;

function setTunnelUrl(url: string): void {
  tunnelPublicUrl = url;
  announceTunnelUrl(url);
}

export function getLanUrls(port: number): string[] {
  const ifaces = os.networkInterfaces();
  const candidates: string[] = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        const ip = iface.address;
        if (!ip.startsWith("169.254.")) {
          candidates.push(ip);
        }
      }
    }
  }
  candidates.sort((a, b) => {
    const score = (ip: string) =>
      ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : ip.startsWith("172.") ? 2 : 3;
    return score(a) - score(b);
  });
  return candidates.map((ip) => `http://${ip}:${port}`);
}

export function attachCompanionApp(app: Express): void {
  boundApp = app;
}

export async function stopLanServer(): Promise<void> {
  if (!lanServer) {
    lanListeningPort = null;
    return;
  }
  await new Promise<void>((resolve) => {
    const srv = lanServer;
    lanServer = null;
    lanListeningPort = null;
    try {
      srv?.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

export async function startLanServer(port: number): Promise<number | null> {
  if (!boundApp) return null;
  if (lanServer && lanListeningPort === port) {
    return lanListeningPort;
  }
  await stopLanServer();

  return await new Promise<number | null>((resolve) => {
    const srv = http.createServer(boundApp!);
    srv.on("error", (err: any) => {
      logger.warn({ err, port }, "Companion LAN server failed to bind");
      lanServer = null;
      lanListeningPort = null;
      resolve(null);
    });
    srv.listen(port, "0.0.0.0", () => {
      lanServer = srv;
      lanListeningPort = port;
      logger.info({ port, urls: getLanUrls(port) }, "Companion LAN listener active on 0.0.0.0");
      resolve(port);
    });
  });
}

function getCloudflaredPaths(): string[] {
  const localToolsDir = path.join(os.homedir(), ".amjaad-tools");
  const exeName = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
  return [
    path.join(localToolsDir, exeName),
    path.resolve(process.cwd(), "tools", exeName),
    path.resolve(process.cwd(), "desktop-app", "tools", exeName),
    path.resolve(process.cwd(), "resources", "tools", exeName),
    exeName, // system PATH
  ];
}

export function findCloudflaredBinary(): string | null {
  for (const candidate of getCloudflaredPaths()) {
    if (candidate === "cloudflared" || candidate === "cloudflared.exe") {
      // Check PATH synchronously using PATHEXT/where is avoided unless invoked; check direct paths first
      const pathEntries = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
      for (const dir of pathEntries) {
        const full = path.join(dir, candidate);
        if (fs.existsSync(full)) return full;
      }
    } else if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function installCloudflaredBinary(): Promise<{ installed: boolean; path?: string; error?: string }> {
  const existing = findCloudflaredBinary();
  if (existing) {
    return { installed: true, path: existing };
  }
  if (tunnelInstallInProgress) {
    return { installed: false, error: "جاري تنزيل أداة الاتصال حالياً، يرجى الانتظار" };
  }
  if (process.platform !== "win32") {
    return { installed: false, error: "يرجى تثبيت cloudflared من مدير الحزم على هذا النظام" };
  }
  tunnelInstallInProgress = true;
  try {
    const toolsDir = path.join(os.homedir(), ".amjaad-tools");
    fs.mkdirSync(toolsDir, { recursive: true });
    const dest = path.join(toolsDir, "cloudflared.exe");
    const url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";
    const resp = await fetch(url);
    if (!resp.ok) {
      return { installed: false, error: `تعذر تنزيل cloudflared (${resp.status})` };
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    const tmpDest = `${dest}.tmp`;
    fs.writeFileSync(tmpDest, buf);
    fs.renameSync(tmpDest, dest);
    return { installed: true, path: dest };
  } catch (err: any) {
    return { installed: false, error: err?.message || "فشل تنزيل أداة الاتصال عن بُعد" };
  } finally {
    tunnelInstallInProgress = false;
  }
}

function endTunnelProcess(): void {
  if (restartTimer) clearTimeout(restartTimer);
  if (checkTimer) clearInterval(checkTimer);
  restartTimer = checkTimer = null;
  answeredOnce = false;
  failedChecks = 0;
  const child = tunnelChild;
  tunnelChild = null;
  try {
    child?.kill();
  } catch {
    // ignore
  }
  setTunnelUrl("");
}

export function stopCloudflareTunnel(): void {
  tunnelWanted = null;
  restartAttempts = 0;
  endTunnelProcess();
  tunnelStatus = "stopped";
  tunnelError = "";
}

function scheduleTunnelRestart(): void {
  if (!tunnelWanted || restartTimer) return;
  const wait = Math.min(RESTART_BASE_MS * 2 ** Math.min(restartAttempts, 10), RESTART_MAX_MS);
  restartAttempts += 1;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    const wanted = tunnelWanted;
    if (!wanted) return;
    startCloudflareTunnel(wanted.port, wanted.token).catch((err) => {
      logger.warn({ err }, "Phone internet link restart failed");
      scheduleTunnelRestart();
    });
  }, wait);
  restartTimer.unref();
}

async function answers(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * After a long outage Cloudflare can forget a free link while cloudflared keeps running, and the
 * phone then gets nothing. Only a link that has answered before is replaced, and only while the
 * internet itself works, so slow DNS for a new address or a dead line never changes the address.
 */
async function checkTunnel(): Promise<void> {
  const [child, url] = [tunnelChild, tunnelPublicUrl];
  if (!child || !url) return;
  const ok = await answers(`${url}/api/healthz`);
  if (tunnelChild !== child) return;
  if (ok) {
    answeredOnce = true;
    failedChecks = 0;
    restartAttempts = 0;
    return;
  }
  if (!answeredOnce) return;
  failedChecks += 1;
  if (failedChecks < FAILED_CHECKS_BEFORE_RESTART) return;
  if (!(await answers("https://www.cloudflare.com/cdn-cgi/trace")) || tunnelChild !== child) return;
  logger.warn("Phone internet link stopped answering, starting a new one");
  endTunnelProcess();
  tunnelStatus = "starting";
  scheduleTunnelRestart();
}

export async function startCloudflareTunnel(localPort: number, tunnelToken?: string): Promise<{ url: string; status: string; error?: string }> {
  const bin = findCloudflaredBinary();
  tunnelWanted = { port: localPort, token: tunnelToken ?? "" };
  if (!bin) {
    tunnelStatus = "error";
    tunnelError = "أداة cloudflared غير مثبتة بعد على جهاز المحل";
    return { url: "", status: tunnelStatus, error: tunnelError };
  }

  endTunnelProcess();
  tunnelStatus = "starting";
  tunnelError = "";

  const args = tunnelToken && tunnelToken.trim().length > 10
    ? ["tunnel", "--no-autoupdate", "run", "--token", tunnelToken.trim()]
    : ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${localPort}`];

  const child = spawn(bin, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  tunnelChild = child;

  const extractUrl = (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && match[0] && tunnelChild === child && match[0] !== tunnelPublicUrl) {
      tunnelStatus = "running";
      tunnelError = "";
      setTunnelUrl(match[0]);
    }
  };

  child.stdout?.on("data", extractUrl);
  child.stderr?.on("data", extractUrl);
  const startedAt = Date.now();
  const onEnd = (reason: string) => {
    if (tunnelChild !== child) return;
    if (Date.now() - startedAt > RESTART_MAX_MS) restartAttempts = 0;
    endTunnelProcess();
    tunnelStatus = "error";
    tunnelError = `انقطع الاتصال الخارجي (${reason}). تعاد المحاولة تلقائياً.`;
    scheduleTunnelRestart();
  };
  child.on("error", (err: NodeJS.ErrnoException) => onEnd(err.code || "تعذر التشغيل"));
  child.on("exit", (code) => onEnd(`رمز ${code ?? "?"}`));

  if (tunnelToken && tunnelToken.trim().length > 10) {
    // Named tunnels use the configured custom domain stored in mobile_remote_url
    tunnelStatus = "running";
    return { url: tunnelPublicUrl, status: tunnelStatus };
  }

  checkTimer = setInterval(() => void checkTunnel(), CHECK_MS);
  checkTimer.unref();

  // Wait up to 8 seconds for quick tunnel URL
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !tunnelPublicUrl && tunnelChild === child) {
    await new Promise((r) => setTimeout(r, 250));
  }
  return { url: tunnelPublicUrl, status: tunnelStatus, error: tunnelError || undefined };
}

export async function syncCompanionNetwork(): Promise<{
  lanEnabled: boolean;
  lanPort: number;
  lanUrls: string[];
  tunnelStatus: string;
  tunnelUrl: string;
  tunnelError: string;
  cloudflaredInstalled: boolean;
  remoteUrl: string;
}> {
  const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
  const lanEnabled = Boolean((settings as any)?.mobile_lan_enabled);
  const rawPort = Number((settings as any)?.mobile_lan_port || 38492);
  const lanPort = Number.isFinite(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 38492;
  const configuredRemote = String((settings as any)?.mobile_remote_url || "").trim().replace(/\/+$/, "");
  const tunnelEnabled = Boolean((settings as any)?.mobile_tunnel_enabled);
  const tunnelToken = String((settings as any)?.mobile_tunnel_token || "").trim();

  if (lanEnabled) {
    await startLanServer(lanPort);
  } else {
    await stopLanServer();
  }

  const localTargetPort = Number(process.env.PORT || 38491);
  if (tunnelEnabled && !tunnelChild) {
    await startCloudflareTunnel(localTargetPort, tunnelToken);
  } else if (!tunnelEnabled && (tunnelChild || tunnelWanted)) {
    stopCloudflareTunnel();
  }
  void refreshSignpost();

  const effectiveRemoteUrl = configuredRemote || tunnelPublicUrl;
  return {
    lanEnabled,
    lanPort,
    lanUrls: lanEnabled && lanListeningPort ? getLanUrls(lanListeningPort) : [],
    tunnelStatus,
    tunnelUrl: tunnelPublicUrl,
    tunnelError,
    cloudflaredInstalled: Boolean(findCloudflaredBinary()),
    remoteUrl: effectiveRemoteUrl,
  };
}

export function getCompanionNetworkSnapshot() {
  const lanPort = lanListeningPort || 38492;
  return {
    lanActive: Boolean(lanServer && lanListeningPort),
    lanPort,
    lanUrls: lanServer && lanListeningPort ? getLanUrls(lanListeningPort) : [],
    tunnelStatus,
    tunnelUrl: tunnelPublicUrl,
    tunnelError,
    cloudflaredInstalled: Boolean(findCloudflaredBinary()),
  };
}
