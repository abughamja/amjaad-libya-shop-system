import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { clientError } from "./lib/clientErrors";

const app: Express = express();

// One string per query key (the last one wins). The default parser turns `?date=a&date=b` into an
// array, which routes then pass straight to SQL and crash on. No client sends repeated keys.
app.set("query parser", (qs: string) => Object.fromEntries(new URLSearchParams(qs)));

app.use(
  pinoHttp({
    logger,
    // Phones and the print-job poller call every few seconds; logging each success would grow the
    // shop's log by megabytes a day. Only failed requests are written.
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "silent";
    },
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
const LOCAL_ORIGIN_REGEX = /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|null|file:\/\/.*|app:\/\/.*)$/i;

app.use(
  cors({
    origin(requestOrigin, callback) {
      // Allow requests with no origin (Electron desktop, curl, or same-origin) or local development origins
      if (!requestOrigin || LOCAL_ORIGIN_REGEX.test(requestOrigin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  }),
);
// A backup file grows with the shop (about 25 MB a year), so its route reads the body itself with a higher
// limit, after checking that an owner sent it
const jsonBody = express.json({ limit: "10mb" });
app.use((req, res, next) => (req.method === "POST" && req.path === "/api/backup/import" ? next() : jsonBody(req, res, next)));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

app.use("/api", router);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "المسار غير موجود", code: "NOT_FOUND" });
});

// Last stop for errors thrown or passed to next(err): always answer JSON (never Express's HTML
// page or a hung request) and log the cause, without leaking internals to the client.
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: "بيانات الطلب غير صالحة", code: "INVALID_JSON" });
    return;
  }
  if (err?.type === "entity.too.large") {
    res.status(413).json({ error: "حجم البيانات المرسلة كبير جداً", code: "PAYLOAD_TOO_LARGE" });
    return;
  }
  const ce = clientError(err);
  if (ce && !res.headersSent) {
    (req.log ?? logger).warn({ err }, "Request rejected: invalid input");
    res.status(ce.status).json(ce.body);
    return;
  }
  (req.log ?? logger).error({ err }, "Unhandled request error");
  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(500).json({ error: "حدث خطأ غير متوقع في الخادم، حاول مرة أخرى", code: "SERVER_ERROR" });
});

export default app;
