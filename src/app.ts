import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";

const app = express();

app.disable("x-powered-by");

const helmetFactory: unknown =
  typeof helmet === "function"
    ? helmet
    : (helmet as unknown as { default: unknown }).default;

if (typeof helmetFactory !== "function") {
  throw new Error("Helmet middleware initialization failed");
}

app.use(helmetFactory());

app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  })
);

app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to BloodBridge API",
    version: "1.0.0",
  });
});

app.get("/api/health", (_req, res) => {
  res.status(200).json({
    success: true,
    service: "BloodBridge API",
    status: "running",
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

export default app;
