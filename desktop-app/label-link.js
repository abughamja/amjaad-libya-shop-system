// The Bluetooth connection of the label printer. Connecting takes a few seconds and every label used to
// connect again, so the helper (raw-printer.ps1 -Serve) stays open for a while after a label and takes the
// next one at once. Then it lets go, so that a phone can use the printer.
// No Electron in here: scripts/label-test.mjs runs it against the real helper with a pretended port.
const { spawn } = require("child_process");
const readline = require("readline");

/**
 * send() answers { success }, or { success: false, error, sent }. `sent` means that the label left for the
 * printer, so it must not be printed another way. NOT_BLUETOOTH: a printer that is left to Windows.
 */
function createLabelLink({ script, idleMs = 30000, connectMs = 25000, sendMs = 30000 }) {
  let link = null;
  let queue = Promise.resolve();
  const notBluetooth = new Set();

  function start(name) {
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", typeof script === "function" ? script() : script, "-PrinterName", name, "-Serve"], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const l = { name, child, open: true };
    let waiting = null;
    const answer = (a) => {
      const resolve = waiting;
      waiting = null;
      if (resolve) resolve(a);
    };
    l.next = (ms) =>
      new Promise((resolve) => {
        if (!l.open) return resolve({ error: "BT_NO_ANSWER" });
        const timer = setTimeout(() => child.kill(), ms);
        waiting = (a) => {
          clearTimeout(timer);
          resolve(a);
        };
      });
    l.closed = new Promise((resolve) => {
      const gone = () => {
        l.open = false;
        answer({ error: "BT_NO_ANSWER" });
        resolve();
      };
      child.on("close", gone);
      child.on("error", gone);
    });
    child.stdin.on("error", () => {});
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        answer(JSON.parse(line));
      } catch {
        // not an answer
      }
    });
    l.ready = l.next(connectMs);
    return l;
  }

  /** Lets go of the printer. The port is free once this is done. */
  async function drop() {
    const l = link;
    link = null;
    if (!l) return;
    clearTimeout(l.idle);
    l.child.stdin.end();
    const timer = setTimeout(() => l.child.kill(), 5000);
    await l.closed;
    clearTimeout(timer);
  }

  async function connect(name) {
    if (link && (link.name !== name || !link.open)) await drop();
    const reused = Boolean(link);
    if (!link) link = start(name);
    const l = link;
    clearTimeout(l.idle);
    const ready = await l.ready;
    if (!ready.ready) {
      if (ready.error === "NOT_BLUETOOTH") notBluetooth.add(name);
      await drop();
      return { error: ready.error };
    }
    l.idle = setTimeout(() => inTurn(() => (link === l ? drop() : undefined)), idleMs);
    return { l, reused };
  }

  async function deliver(name, base64) {
    for (;;) {
      const { l, reused, error } = await connect(name);
      if (error) return { success: false, sent: false, error };
      clearTimeout(l.idle);
      const used = l.used;
      l.used = true;
      l.child.stdin.write(`${base64}\n`);
      const res = await l.next(sendMs);
      if (res.success) {
        l.idle = setTimeout(() => inTurn(() => (link === l ? drop() : undefined)), idleMs);
        return { success: true };
      }
      await drop();
      // Switched off and on since its last label: that connection was dead before this label, so try a new one
      if (!(reused && used)) return { success: false, sent: true, error: res.error || "BT_NO_ANSWER" };
    }
  }

  function inTurn(task) {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }
  const leftToWindows = (name) => !name || notBluetooth.has(name);

  return {
    /** Connects ahead of a label, while its window is open. */
    prepare: (name) => (leftToWindows(name) ? Promise.resolve() : inTurn(() => connect(name)).then(() => {})),
    send: (name, base64) => (leftToWindows(name) ? Promise.resolve({ success: false, sent: false, error: "NOT_BLUETOOTH" }) : inTurn(() => deliver(name, base64))),
    close: () => inTurn(drop),
    /** Printers can be paired or removed while the app runs. */
    forget: () => notBluetooth.clear(),
  };
}

/**
 * Chooses the printer when a label goes over the window's own Bluetooth, for a printer that Windows does not
 * know (Electron's select-bluetooth-device, called again for every device that is found). A device with the
 * name of a printer is taken at once, never just the first one nearby: that is often somebody's phone. The
 * other names are shown to the user (components/bluetooth-picker.tsx), who chooses one or stops the search.
 */
const PRINTER_NAME = /pt-?\d{3}|print|mpt|rpp|label|thermal|tsc|\bpos\b|pos-?\d|goojprt|rongta|zebra/i;
function createPrinterChooser({ waitMs = 60000 } = {}) {
  let search = null;
  const finish = (id) => {
    if (!search) return;
    const { timer, callback } = search;
    search = null;
    clearTimeout(timer);
    // An empty id ends the search, and the screen says so
    callback(id);
  };
  return {
    found(event, devices, callback) {
      event.preventDefault();
      search ??= { timer: setTimeout(() => finish(""), waitMs) };
      search.callback = callback;
      search.devices = (devices ?? []).map((d) => ({ id: d.deviceId, name: d.deviceName || "" }));
      const printer = search.devices.find((d) => PRINTER_NAME.test(d.name));
      if (printer) finish(printer.id);
    },
    nearby: () => (search ? search.devices : []),
    choose: finish,
  };
}

module.exports = { createLabelLink, createPrinterChooser };
