import "dotenv/config";

const port = Number(process.env.PORT || 5000);
const mongoUri = process.env.MONGODB_URI;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Invalid PORT configuration");
}

if (!mongoUri) {
  throw new Error("MONGODB_URI is missing");
}

export const env = {
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: port,
  CLIENT_URL:
    process.env.CLIENT_URL || "http://localhost:3000",
  MONGODB_URI: mongoUri,
  MONGODB_DB: process.env.MONGODB_DB || "bloodbridge",
};
