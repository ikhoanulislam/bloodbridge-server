import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";

import { db, mongoClient } from "./database.js";
import { env } from "./env.js";

const secret = process.env.BETTER_AUTH_SECRET;
const baseURL = process.env.BETTER_AUTH_URL;

if (!secret || !baseURL) {
  throw new Error("Better Auth environment variables are missing");
}

export const auth = betterAuth({
  appName: "BloodBridge",

  secret,
  baseURL,
  basePath: "/api/auth",

  database: mongodbAdapter(db, {
    client: mongoClient,
  }),

  trustedOrigins: [env.CLIENT_URL],

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    minPasswordLength: 8,
    maxPasswordLength: 128,
  },

  // JWT configuration
  plugins: [
    jwt({
      jwt: {
        issuer: "bloodbridge-api",
        audience: "bloodbridge-client",
        expirationTime: "15m",

       definePayload: ({ user, session }) => ({
  id: user.id,
  sid: session.id,
}),
      },
    }),
  ],

  // Blocked account protection
  databaseHooks: {
    session: {
      create: {
        before: async (session, ctx) => {
          const user =
            await ctx?.context.internalAdapter.findUserById(
              session.userId
            );

          if (
            !user ||
            (user as { status?: string }).status !== "active"
          ) {
            throw new APIError("FORBIDDEN", {
              message: "Your account is not active",
            });
          }
        },
      },
    },
  },

  // User schema
  user: {
    additionalFields: {
      bloodGroup: {
        type: "string",
        required: true,
      },

      division: {
        type: "string",
        required: true,
      },

      district: {
        type: "string",
        required: true,
      },

      upazila: {
        type: "string",
        required: true,
      },

      // Server-controlled role
      role: {
        type: "string",
        required: false,
        defaultValue: "donor",
        input: false,
      },

      // Server-controlled account status
      status: {
        type: "string",
        required: false,
        defaultValue: "active",
        input: false,
      },
    },
  },
});