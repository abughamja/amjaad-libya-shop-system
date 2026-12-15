import { createRoot } from "react-dom/client";
import { setBaseUrl, setAuthTokenGetter } from "@workspace/api-client-react";
import App from "./App";
import "./cairo-font.css";
import "./index.css";

// Configure API client directly for local desktop communication
setBaseUrl("http://127.0.0.1:38491");
setAuthTokenGetter(() => localStorage.getItem("token"));

// Global fetch interceptor to guarantee direct routing without complications
const originalFetch = window.fetch;
window.fetch = async (input, init = {}) => {
  let urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (urlStr.startsWith("/api")) {
    urlStr = "http://127.0.0.1:38491" + urlStr;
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
