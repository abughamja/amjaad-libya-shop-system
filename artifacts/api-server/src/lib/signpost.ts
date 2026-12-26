import crypto from "crypto";
import { db, companySettingsTable, sqliteClient } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger.js";

/**
 * Fixed phone address on the shop's own web hosting ("signpost").
 *
 * The free Cloudflare link gets a new address on every start. The PC writes that address,
 * encrypted, to one small PHP file on the shop's hosting. A phone that cannot connect reads it
 * from there and carries on. The hosting never sees the address itself, sales or passwords:
 *  - the write token stays on the PC; the PHP file only holds its SHA-256
 *  - the AES key goes to a phone when it is paired, so neither the hosting nor a visitor can read
 *    the address or invent one the phone would accept
 */

const WRITE_TOKEN = "signpost_write_token";
const PHONE_KEY = "signpost_phone_key";
const AAD = Buffer.from("amjaad-link-v1");
const APP_MARK = "amjaad-link";
const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_BASE_MS = Number(process.env.LINK_RETRY_BASE_MS) || 15_000;
const RETRY_MAX_MS = 5 * 60_000;
/** Written again now and then, so a hosting folder that was emptied or restored heals itself. */
const REFRESH_MS = 60 * 60_000;

export type SignpostState = "off" | "waiting" | "ok" | "error";
export interface SignpostStatus {
  state: SignpostState;
  error: string;
  savedAt: string | null;
}

let status: SignpostStatus = { state: "off", error: "", savedAt: null };
let tunnelUrl = "";
let timer: NodeJS.Timeout | null = null;
let failures = 0;
let running: Promise<void> | null = null;
let runAgain = false;

async function getSecret(name: string): Promise<string> {
  await sqliteClient.execute({
    sql: "INSERT OR IGNORE INTO app_secrets (key, value) VALUES (?, ?)",
    args: [name, crypto.randomBytes(32).toString("base64url")],
  });
  const row = await sqliteClient.execute({ sql: "SELECT value FROM app_secrets WHERE key = ?", args: [name] });
  return String(row.rows[0]?.value ?? "");
}

export const getSignpostPhoneKey = () => getSecret(PHONE_KEY);

/** Returns the address to store, "" to switch the feature off, or null when it cannot be used. */
export function normalizeSignpostUrl(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (text.length > 300) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
  if (url.username || url.password) return null;
  if (!local && (!url.hostname.includes(".") || url.hostname.endsWith(".trycloudflare.com"))) return null;
  url.search = "";
  url.hash = "";
  // A folder without its last slash answers with a redirect, which would drop the POST body
  if (!url.pathname.endsWith("/") && !url.pathname.split("/").pop()!.includes(".")) url.pathname += "/";
  return url.toString();
}

export function sealAddress(address: string, phoneKey: string, at = Date.now()): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", Buffer.from(phoneKey, "base64url"), iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(JSON.stringify({ url: address, at }), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

export function openAddress(sealed: string, phoneKey: string): { url: string; at: number } | null {
  try {
    const [version, iv, body] = sealed.split(".");
    if (version !== "v1") return null;
    const raw = Buffer.from(body, "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", Buffer.from(phoneKey, "base64url"), Buffer.from(iv, "base64url"));
    decipher.setAAD(AAD);
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

/** The one file the owner uploads. Works on PHP 5.6 and later, with no extensions. */
export async function buildHostingFile(): Promise<string> {
  const tokenHash = crypto.createHash("sha256").update(await getSecret(WRITE_TOKEN)).digest("hex");
  return `<?php
/*
 * منظومة أمجاد للمبيعات: عنوان اتصال الهاتف بكمبيوتر المحل
 *
 * Keeps the shop computer's current address so that a paired phone can find it.
 * The address is encrypted: this website and its visitors cannot read it.
 * No sales, customers or passwords are ever sent here.
 *
 * Upload it as index.php to a folder of its own (for example the folder of pos.yourshop.ly).
 */
error_reporting(0);
ini_set('display_errors', '0');

$tokenHash = '${tokenHash}';
$file = __DIR__ . '/amjaad-address.txt';
$format = '/^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,1400}$/D';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-LiteSpeed-Cache-Control: no-cache');
header('X-Robots-Tag: noindex, nofollow');
header('X-Content-Type-Options: nosniff');
header('Vary: Accept');

function reply($status, $body) {
    http_response_code($status);
    echo json_encode(array('app' => '${APP_MARK}') + $body);
    exit;
}

if (isset($_SERVER['REQUEST_METHOD']) && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $token = isset($_POST['token']) && is_string($_POST['token']) ? $_POST['token'] : '';
    $data = isset($_POST['data']) && is_string($_POST['data']) ? $_POST['data'] : '';
    if (!hash_equals($tokenHash, hash('sha256', $token))) reply(403, array('error' => 'token'));
    if (!preg_match($format, $data)) reply(400, array('error' => 'data'));
    $temp = $file . '.' . getmypid() . '.tmp';
    if (file_put_contents($temp, $data) !== strlen($data) || !rename($temp, $file)) {
        @unlink($temp);
        reply(500, array('error' => 'write'));
    }
    reply(200, array('ok' => true));
}

// Web browsers ask for a web page; the app and the phone never do. A visitor finds nothing here.
if (isset($_SERVER['HTTP_ACCEPT']) && strpos($_SERVER['HTTP_ACCEPT'], 'text/html') !== false) {
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    exit('<!DOCTYPE html><title>404 Not Found</title><h1>Not Found</h1><p>The requested page was not found.</p>');
}

$data = is_file($file) ? trim((string) file_get_contents($file)) : '';
reply(200, array('v' => 1, 'data' => preg_match($format, $data) ? $data : ''));
`;
}

class SignpostError extends Error {}

async function callHosting(url: string, init?: RequestInit): Promise<any> {
  const host = new URL(url).host;
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err: any) {
    const code = String(err?.cause?.code ?? "");
    if (/CERT|SSL|TLS|SELF_SIGNED|ALTNAME/i.test(code)) {
      throw new SignpostError(`شهادة الأمان (SSL) للعنوان ${host} غير صالحة. فعّلها من لوحة الاستضافة.`);
    }
    throw new SignpostError(`تعذر الوصول إلى ${host}. تأكد من الإنترنت ومن كتابة العنوان.`);
  }
  const text = await res.text().catch(() => "");
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not our file: handled below
  }
  if (body?.app !== APP_MARK) {
    if (text.includes("$tokenHash")) {
      throw new SignpostError(`الاستضافة ${host} لا تشغّل ملفات PHP. فعّل PHP لهذا العنوان من لوحة الاستضافة.`);
    }
    throw new SignpostError(`العنوان ${host} لا يعرض ملف أمجاد. ارفع الملف index.php إلى مجلد هذا العنوان.`);
  }
  if (body.error === "token") {
    throw new SignpostError("ملف الاستضافة قديم أو من جهاز آخر. نزّل الملف من جديد وارفعه بدل القديم.");
  }
  if (body.error === "write") {
    throw new SignpostError("الاستضافة لا تسمح بالحفظ داخل المجلد. اضبط صلاحية المجلد على 755.");
  }
  if (!res.ok || body.error) throw new SignpostError(`رفضت الاستضافة حفظ العنوان (${res.status}).`);
  return body;
}

async function saveAddress(hostingUrl: string, address: string): Promise<void> {
  const [token, key] = [await getSecret(WRITE_TOKEN), await getSecret(PHONE_KEY)];
  await callHosting(hostingUrl, {
    method: "POST",
    body: new URLSearchParams({ token, data: sealAddress(address, key) }),
  });
}

async function readSettings(): Promise<{ hostingUrl: string; address: string }> {
  const [row] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
  const fixed = String(row?.mobile_remote_url || "").trim().replace(/\/+$/, "");
  return { hostingUrl: String(row?.mobile_signpost_url || "").trim(), address: fixed || tunnelUrl };
}

function schedule(ms: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void refreshSignpost(), ms);
  timer.unref();
}

async function runOnce(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  try {
    const { hostingUrl, address } = await readSettings();
    if (!hostingUrl) {
      failures = 0;
      status = { state: "off", error: "", savedAt: null };
      return;
    }
    if (!address) {
      status = { ...status, state: "waiting", error: "" };
      return;
    }
    await saveAddress(hostingUrl, address);
    failures = 0;
    status = { state: "ok", error: "", savedAt: new Date().toISOString() };
    schedule(REFRESH_MS);
  } catch (err: any) {
    if (failures === 0) logger.warn({ err }, "Could not save the phone address on the hosting");
    failures += 1;
    status = {
      ...status,
      state: "error",
      error: err instanceof SignpostError ? err.message : "تعذر حفظ عنوان الهاتف على الاستضافة.",
    };
    schedule(Math.min(RETRY_BASE_MS * 2 ** Math.min(failures - 1, 10), RETRY_MAX_MS));
  }
}

/** Saves the current address on the hosting; calls that arrive meanwhile lead to one more run. */
export async function refreshSignpost(): Promise<void> {
  if (running) {
    runAgain = true;
    return running;
  }
  running = (async () => {
    do {
      runAgain = false;
      await runOnce();
    } while (runAgain);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Called whenever the Cloudflare link gets an address, or loses it (""). */
export function announceTunnelUrl(url: string): void {
  if (tunnelUrl === url) return;
  tunnelUrl = url;
  void refreshSignpost();
}

export const getSignpostStatus = (): SignpostStatus => ({ ...status });

/** Saves the address and reads it back the way a phone does. Throws a message for the owner. */
export async function testSignpost(): Promise<void> {
  const { hostingUrl, address } = await readSettings();
  if (!hostingUrl) throw new SignpostError("اكتب عنوان الاستضافة واحفظه أولاً.");
  if (!address) throw new SignpostError("شغّل الاتصال الخارجي أولاً، ثم أعد الاختبار.");
  await refreshSignpost();
  if (status.state !== "ok") throw new SignpostError(status.error || "تعذر حفظ عنوان الهاتف على الاستضافة.");
  const body = await callHosting(hostingUrl);
  if (openAddress(String(body.data ?? ""), await getSecret(PHONE_KEY))?.url !== address) {
    throw new SignpostError("حُفظ العنوان لكن الاستضافة تعرض نسخة قديمة. أوقف التخزين المؤقت (Cache) لهذا العنوان.");
  }
}

export const isSignpostError = (err: unknown): err is Error => err instanceof SignpostError;
