// Runs in the sandboxed main window before the UI loads. The UI gets no Node.js access;
// it can only call the IPC channels listed here (hardware and the app's own update).
const { contextBridge, ipcRenderer } = require("electron");

const ALLOWED_CHANNELS = new Set([
  "get-printers",
  "print-silent",
  "print-raw",
  "prepare-label-printer",
  "bluetooth-nearby",
  "bluetooth-choose",
  "kick-cash-drawer",
  "read-scale-weight",
  "scale-read-weight",
  "scale-get-ports",
  "update-status",
  "update-check",
  "update-download",
  "update-install",
]);

contextBridge.exposeInMainWorld("amjaadDesktop", {
  invoke(channel, args) {
    if (!ALLOWED_CHANNELS.has(channel)) {
      return Promise.reject(new Error(`IPC channel not allowed: ${channel}`));
    }
    return ipcRenderer.invoke(channel, args);
  },
});
