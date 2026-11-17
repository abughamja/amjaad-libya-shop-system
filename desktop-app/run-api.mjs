import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { spawn } from "child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let envVars = {};
try {
  const envContent = fs.readFileSync(
    path.join(__dirname, "bundled/.env"),
    "utf-8",
  );
  envContent.split("\n").forEach((line) => {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (match) {
      envVars[match[1].trim()] = match[2].trim();
    }
  });
} catch (e) {
  console.error("Failed to read .env", e);
}

const backendPath = path.join(__dirname, "bundled/api-server/index.mjs");
console.log("Starting production backend: ", backendPath);

const backendProcess = spawn("node", [backendPath], {
  env: {
    ...process.env,
    ...envVars,
    NODE_ENV: "production",
    PORT: "8080",
  },
});

backendProcess.stdout.on("data", (data) => console.log(`Backend: ${data}`));
backendProcess.stderr.on("data", (data) =>
  console.error(`Backend Err: ${data}`),
);

backendProcess.on("exit", (code) => {
  console.log("Backend exited with code", code);
});
