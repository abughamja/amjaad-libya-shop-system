import { createRoot } from "react-dom/client";
import { setBaseUrl, setAuthTokenGetter } from "@workspace/api-client-react";
import App from "./App";
import "./cairo-font.css";
import "./index.css";

// The desktop build talks straight to its bundled API on 38491. Under the Vite dev server keep
// /api relative, so the dev proxy (BACKEND_PORT) decides where calls go: a developer or a test
// in a browser must never write into the installed shop app's live database by accident.
const API_ORIGIN = import.meta.env.DEV ? "" : "http://127.0.0.1:38491";
setBaseUrl(API_ORIGIN || null);
setAuthTokenGetter(() => localStorage.getItem("token"));

// Global fetch interceptor to guarantee direct routing without complications
const originalFetch = window.fetch;
window.fetch = async (input, init = {}) => {
  let urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (API_ORIGIN && urlStr.startsWith("/api")) {
    urlStr = API_ORIGIN + urlStr;
  }
  
  const token = localStorage.getItem("token");
  const headers = new Headers(init.headers || (typeof input !== "string" && !(input instanceof URL) ? input.headers : {}));
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  
  const res = await originalFetch(urlStr, { ...init, headers });

  // Expired/invalid session or deleted account: drop the token and return to the login screen
  if (res.status === 401 && token && urlStr.includes("/api/") && !urlStr.includes("/api/auth/login")) {
    localStorage.removeItem("token");
    window.location.hash = "#/login";
    window.location.reload();
  }

  return res;
};

createRoot(document.getElementById("root")!).render(<App />);
