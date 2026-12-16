import { MongoClient } from "mongodb";
import { env } from "./env.js";

export const mongoClient = new MongoClient(env.MONGODB_URI, {
  maxPoolSize: 10,
  minPoolSize: 0,
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
});

export const db = mongoClient.db(env.MONGODB_DB);

export async function connectDatabase(): Promise<void> {
  await mongoClient.connect();
  await db.command({ ping: 1 });

  console.log("MongoDB connected successfully");
  console.log(`Database: ${env.MONGODB_DB}`);
}

export async function disconnectDatabase(): Promise<void> {
  await mongoClient.close();
  console.log("MongoDB connection closed");
}
