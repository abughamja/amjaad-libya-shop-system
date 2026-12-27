// Updates the installed app from its GitHub releases: finds a newer version, downloads its installer,
// checks it against the checksum GitHub publishes, and starts it. No Electron here, so
// scripts/updater-test.mjs can run it against a pretend GitHub.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const REPO = "abughamja/amjaad-libya-shop-system";
const FEED = `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPO}/releases/download/`;
const MAX_BYTES = 1e9;

class UpdateError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

const parseVersion = (text) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text ?? "").trim())?.slice(1).map(Number) ?? null;

/** True when version `a` is higher than `b`. A version that cannot be read is never newer. */
function isNewer(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The installer of a release, or an error when the release does not carry one that can be checked. */
function readRelease(release, downloads) {
  const latest = parseVersion(release?.tag_name)?.join(".");
  if (!latest) throw new UpdateError("BAD_RELEASE", `tag ${release?.tag_name}`);
  const name = `Amjaad-Sales-System-Setup-${latest}.exe`;
  const asset = (Array.isArray(release.assets) ? release.assets : []).find((a) => a?.name === name);
  if (!asset) throw new UpdateError("NO_INSTALLER", name);
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? "")?.[1]?.toLowerCase();
  const url = String(asset.browser_download_url ?? "");
  if (!sha256 || !url.startsWith(downloads) || !(asset.size > 0 && asset.size < MAX_BYTES)) throw new UpdateError("BAD_RELEASE", name);
  return { version: latest, name, url, sha256, size: asset.size, title: String(release.name ?? ""), publishedAt: release.published_at ?? null, page: `https://github.com/${REPO}/releases/tag/v${latest}` };
}

async function sha256Of(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * No questions, a progress window, then the new version opens by itself (installer.nsh). The installer reads
 * from Windows where the app is and whether it is for one user or for all, and then asks for permission.
 */
const INSTALL_ARGS = ["--updated", "--force-run"];

/**
 * @param current   version of the running app
 * @param dir       folder for the downloaded installer
 * @param fetch     Electron's net.fetch in the app, which follows the PC's proxy settings
 * @param quit      closes the app once the installer has started
 */
function createUpdater({ current, dir, fetch, quit, log = () => {}, feed = FEED, downloads = DOWNLOADS, launch = run, retryMs = 3000, stallMs = 60_000 }) {
  // idle -> downloading -> ready -> installing, or failed with an error code
  let status = { phase: "idle", percent: 0, error: null };
  let found = null;

  const ask = async (url, init) => {
    try {
      return await fetch(url, init);
    } catch (e) {
      throw new UpdateError("OFFLINE", e?.message);
    }
  };
  const sizeOf = (file) => (fs.existsSync(file) ? fs.statSync(file).size : 0);
  const fail = (e) => {
    status = { phase: "failed", percent: 0, error: e instanceof UpdateError ? e.code : e?.code === "ENOSPC" ? "DISK_FULL" : "DISK" };
    log(`Update: ${e?.message}\n`);
  };

  async function check() {
    const res = await ask(feed, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Amjaad-Sales-System" },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 403 || res.status === 429) throw new UpdateError("BUSY", `HTTP ${res.status}`);
    if (!res.ok) throw new UpdateError("NO_ACCESS", `HTTP ${res.status}`);
    const release = readRelease(await res.json().catch(() => null), downloads);
    const busy = status.phase === "downloading" || status.phase === "installing";
    if (!busy) found = isNewer(release.version, current) ? release : null;
    return { current, latest: release.version, available: isNewer(release.version, current), title: release.title, size: release.size, page: release.page };
  }

  /** One connection. What arrives is added to the .part file, so the next one can go on from there. */
  async function receive(release, part) {
    let have = sizeOf(part);
    if (have === release.size) return;
    if (have > release.size) have = 0;
    const stop = new AbortController();
    let timer = setTimeout(() => stop.abort(), stallMs);
    let out;
    try {
      const res = await ask(release.url, {
        headers: { "User-Agent": "Amjaad-Sales-System", ...(have ? { Range: `bytes=${have}-` } : {}) },
        signal: stop.signal,
      });
      if (res.status >= 500) throw new UpdateError("OFFLINE", `HTTP ${res.status}`);
      if (!res.ok || !res.body) throw new UpdateError("NO_ACCESS", `HTTP ${res.status}`);
      if (res.status !== 206) have = 0;
      out = await fs.promises.open(part, have ? "a" : "w");
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read().catch((e) => {
          throw new UpdateError("OFFLINE", e?.message);
        });
        if (done) break;
        have += value.length;
        if (have > release.size) throw new UpdateError("DAMAGED", "longer than announced");
        await out.writeFile(value);
        status = { phase: "downloading", percent: Math.floor((have / release.size) * 100), error: null };
        clearTimeout(timer);
        timer = setTimeout(() => stop.abort(), stallMs);
      }
      if (have < release.size) throw new UpdateError("OFFLINE", `stopped at ${have} of ${release.size}`);
    } finally {
      clearTimeout(timer);
      stop.abort();
      await out?.close();
    }
  }

  /** Downloads the version that check() found. The app goes on working meanwhile; see status(). */
  async function download() {
    if (["downloading", "ready", "installing"].includes(status.phase)) return;
    if (!found) return fail(new UpdateError("UP_TO_DATE"));
    status = { phase: "downloading", percent: 0, error: null };
    const release = found;
    const file = path.join(dir, release.name);
    const part = `${file}.part`;
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const old of fs.readdirSync(dir)) if (!old.startsWith(release.name)) fs.rmSync(path.join(dir, old), { force: true, recursive: true });
      if (sizeOf(file) !== release.size) {
        for (let misses = 0; ; ) {
          const before = sizeOf(part);
          try {
            await receive(release, part);
            break;
          } catch (e) {
            if (e?.code === "DAMAGED") fs.rmSync(part, { force: true });
            if (e?.code !== "OFFLINE") throw e;
            misses = sizeOf(part) > before ? 1 : misses + 1;
            if (misses >= 5) throw e;
            await new Promise((r) => setTimeout(r, retryMs * misses));
          }
        }
        fs.renameSync(part, file);
      }
      await verify(release, file);
      status = { phase: "ready", percent: 100, error: null };
    } catch (e) {
      fail(e);
    }
  }

  async function verify(release, file) {
    if (sizeOf(file) === release.size && (await sha256Of(file)) === release.sha256) return;
    fs.rmSync(file, { force: true });
    throw new UpdateError("DAMAGED", "checksum differs");
  }

  /** Hands over to the downloaded installer, which closes what is left of the app and opens the new version. */
  async function install() {
    if (status.phase !== "ready") return;
    status = { phase: "installing", percent: 100, error: null };
    try {
      const file = path.join(dir, found.name);
      await verify(found, file); // again, because it may have waited on the disk for hours
      log(`Updating from ${current} to ${found.version}\n`);
      await launch(file, INSTALL_ARGS);
      quit();
    } catch (e) {
      fail(e);
    }
  }

  /** Some time after the app has opened: the installer it came from is not needed any more. */
  function cleanUp() {
    if (status.phase !== "idle") return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      log(`Old installer not removed: ${e?.message}\n`);
    }
  }

  return { check, download, install, cleanUp, status: () => ({ ...status, current, latest: found?.version ?? null }) };
}

const run = (file, args) => new Promise((resolve, reject) => {
  const child = spawn(file, args, { detached: true, stdio: "ignore" });
  child.once("error", (e) => reject(new UpdateError("CANNOT_START", e?.message)));
  child.once("spawn", () => {
    child.unref();
    resolve();
  });
});

module.exports = { createUpdater, isNewer, INSTALL_ARGS };
