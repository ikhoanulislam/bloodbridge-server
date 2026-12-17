import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";
import { db } from "./config/database.js";

const app = express();

app.disable("x-powered-by");

// Security middleware
const helmetFactory: unknown =
  typeof helmet === "function"
    ? helmet
    : (helmet as unknown as { default: unknown }).default;

if (typeof helmetFactory !== "function") {
  throw new Error("Helmet middleware initialization failed");
}

app.use(helmetFactory());

// CORS configuration
app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  })
);

// JSON parser
app.use(express.json({ limit: "1mb" }));

// Welcome route
app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to BloodBridge API",
    version: "1.0.0",
  });
});

// API and database health check
app.get("/api/health", async (_req, res) => {
  try {
    await db.command({ ping: 1 });

    res.status(200).json({
      success: true,
      service: "BloodBridge API",
      status: "running",
      database: "connected",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({
      success: false,
      service: "BloodBridge API",
      status: "degraded",
      database: "disconnected",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    });
  }
});

// 404 handler
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

export default app;