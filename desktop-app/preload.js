// Runs in the sandboxed main window before the UI loads. The UI gets no Node.js access;
// it can only call the hardware IPC channels listed here.
const { contextBridge, ipcRenderer } = require("electron");

const ALLOWED_CHANNELS = new Set([
  "get-printers",
  "print-silent",
  "print-raw",
  "kick-cash-drawer",
  "read-scale-weight",
  "scale-read-weight",
  "scale-get-ports",
]);

contextBridge.exposeInMainWorld("amjaadDesktop", {
  invoke(channel, args) {
    if (!ALLOWED_CHANNELS.has(channel)) {
      return Promise.reject(new Error(`IPC channel not allowed: ${channel}`));
    }
    return ipcRenderer.invoke(channel, args);
  },
});
