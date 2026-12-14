import http from "http";
import os from "os";
import fs from "fs";
import path from "path";
import { spawn, type ChildProcess } from "child_process";
import type { Express } from "express";
import { db, companySettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger.js";

let boundApp: Express | null = null;
let lanServer: http.Server | null = null;
let lanListeningPort: number | null = null;

let tunnelChild: ChildProcess | null = null;
let tunnelPublicUrl = "";
let tunnelStatus: "stopped" | "starting" | "running" | "error" = "stopped";
let tunnelError = "";
let tunnelInstallInProgress = false;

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

export function stopCloudflareTunnel(): void {
  if (tunnelChild) {
    try {
      tunnelChild.kill();
    } catch {
      // ignore
    }
    tunnelChild = null;
  }
  tunnelPublicUrl = "";
  tunnelStatus = "stopped";
  tunnelError = "";
}

export async function startCloudflareTunnel(localPort: number, tunnelToken?: string): Promise<{ url: string; status: string; error?: string }> {
  const bin = findCloudflaredBinary();
  if (!bin) {
    tunnelStatus = "error";
    tunnelError = "أداة cloudflared غير مثبتة بعد على جهاز المحل";
    return { url: "", status: tunnelStatus, error: tunnelError };
  }

  stopCloudflareTunnel();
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
    if (match && match[0]) {
      tunnelPublicUrl = match[0];
      tunnelStatus = "running";
    }
  };

  child.stdout?.on("data", extractUrl);
  child.stderr?.on("data", extractUrl);
  child.on("exit", (code) => {
    if (tunnelChild === child) {
      tunnelChild = null;
      if (tunnelStatus !== "stopped") {
        tunnelStatus = code === 0 ? "stopped" : "error";
        if (code !== 0 && !tunnelError) {
          tunnelError = `توقف نفق الاتصال (رمز ${code ?? "?"})`;
        }
      }
    }
  });

  if (tunnelToken && tunnelToken.trim().length > 10) {
    // Named tunnels use the configured custom domain stored in mobile_remote_url
    tunnelStatus = "running";
    return { url: tunnelPublicUrl, status: tunnelStatus };
  }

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
  } else if (!tunnelEnabled && tunnelChild) {
    stopCloudflareTunnel();
  }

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
