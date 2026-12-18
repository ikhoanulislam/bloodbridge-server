import { chatRouter } from "./routes/chat.routes.js";
import { fundingRouter, fundingWebhook } from "./routes/funding.routes.js";
import { coreRouter } from "./routes/core.routes.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";

import { env } from "./config/env.js";
import { db, mongoClient } from "./config/database.js";
import { auth } from "./config/auth.js";

import {
  verifyJWT,
  requireRoles,
} from "./middlewares/auth.middleware.js";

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

// Ensure MongoDB connection before API requests
app.use("/api", async (_req, res, next) => {
  try {
    await mongoClient.connect();
    next();
  } catch (error) {
    console.error(
      "MongoDB connection failed:",
      error instanceof Error ? error.name : "Unknown"
    );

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

// Better Auth routes
app.all("/api/auth/*splat", toNodeHandler(auth));

app.post("/api/funding/webhook", express.raw({ type: "application/json", limit: "1mb" }), fundingWebhook);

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

// Protected user profile
app.get("/api/me", verifyJWT, (_req, res) => {
  res.status(200).json({
    success: true,
    user: res.locals.authUser,
  });
});

// Donor-only access
app.get(
  "/api/donor/check",
  verifyJWT,
  requireRoles("donor"),
  (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Donor access granted",
    });
  }
);

// Volunteer-only access
app.get(
  "/api/volunteer/check",
  verifyJWT,
  requireRoles("volunteer"),
  (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Volunteer access granted",
    });
  }
);

// Admin-only access
app.get(
  "/api/admin/check",
  verifyJWT,
  requireRoles("admin"),
  (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Admin access granted",
    });
  }
);

app.use("/api", fundingRouter);
app.use("/api", chatRouter);
app.use("/api", coreRouter);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

export default app;
