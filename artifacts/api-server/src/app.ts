import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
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
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

app.use("/api", router);

export default app;
