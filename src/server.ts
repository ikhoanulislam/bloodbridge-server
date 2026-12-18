import app from "./app.js";
import { env } from "./config/env.js";
import {
  connectDatabase,
  disconnectDatabase,
} from "./config/database.js";

async function startServer() {
  try {
    await connectDatabase();

    const server = app.listen(env.PORT, () => {
      console.log("---------------------------------------");
      console.log("BloodBridge API started successfully");
      console.log(`Environment: ${env.NODE_ENV}`);
      console.log(`Server: http://localhost:${env.PORT}`);
      console.log(`Health: http://localhost:${env.PORT}/api/health`);
      console.log("---------------------------------------");
    });

    server.on("error", async (error) => {
      console.error("Server error:", (error as NodeJS.ErrnoException).code ?? error.name);
      await disconnectDatabase();
      process.exit(1);
    });

    function shutdown(signal: string) {
      console.log(`${signal} received. Shutting down...`);

      server.close(async () => {
        try {
          await disconnectDatabase();
          process.exit(0);
        } catch {
          process.exit(1);
        }
      });
    }

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error(
      "Startup failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
}

void startServer();

