import type {
  Request,
  Response,
  NextFunction,
} from "express";

import {
  createLocalJWKSet,
  jwtVerify,
} from "jose";

import { ObjectId } from "mongodb";

import { auth } from "../config/auth.js";
import { db } from "../config/database.js";

type UserRole = "donor" | "volunteer" | "admin";

interface AuthUser {
  _id: ObjectId | string;
  name: string;
  email: string;
  role: UserRole;
  status: "active" | "blocked";
}

interface AuthSession {
  _id: ObjectId | string;
  userId: ObjectId | string;
  expiresAt: Date;
}

// JWT, session and account verification
export async function verifyJWT(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({
      success: false,
      message: "Authentication required",
    });
    return;
  }

  const token = authorization.slice(7).trim();

  let userId: string;
  let sessionId: string;

  // Verify JWT
  try {
    const jwks = createLocalJWKSet(
      await auth.api.getJwks()
    );

    const { payload } = await jwtVerify(token, jwks, {
      issuer: "bloodbridge-api",
      audience: "bloodbridge-client",
      requiredClaims: ["sub", "exp", "sid"],
      algorithms: ["EdDSA"],
    });

    if (
      typeof payload.sub !== "string" ||
      typeof payload.sid !== "string"
    ) {
      throw new Error("Invalid JWT claims");
    }

    userId = payload.sub;
    sessionId = payload.sid;

  } catch {
    res.status(401).json({
      success: false,
      message: "Invalid or expired token",
    });
    return;
  }

  try {
    // Verify session exists and is not expired
    const session = await db
      .collection<AuthSession>("session")
      .findOne({
        _id: ObjectId.isValid(sessionId)
          ? new ObjectId(sessionId)
          : sessionId,

        expiresAt: {
          $gt: new Date(),
        },
      });

    if (
      !session ||
      String(session.userId) !== userId
    ) {
      res.status(401).json({
        success: false,
        message: "Session expired or revoked",
      });
      return;
    }

    // Verify user exists
    const user = await db
      .collection<AuthUser>("user")
      .findOne(
        {
          _id: ObjectId.isValid(userId)
            ? new ObjectId(userId)
            : userId,
        },
        {
          projection: {
            name: 1,
            email: 1,
            role: 1,
            status: 1,
          },
        }
      );

    if (!user) {
      res.status(401).json({
        success: false,
        message: "User not found",
      });
      return;
    }

    // Blocked account protection
    if (user.status !== "active") {
      res.status(403).json({
        success: false,
        message: "Your account is not active",
      });
      return;
    }

    // Attach verified user
    res.locals.authUser = {
      id: userId,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
    };

    next();

  } catch {
    res.status(503).json({
      success: false,
      message: "Unable to verify account",
    });
  }
}

// Role-based access control
export function requireRoles(...allowedRoles: UserRole[]) {
  return (
    _req: Request,
    res: Response,
    next: NextFunction
  ): void => {
    const user = res.locals.authUser;

    if (!user) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    if (!allowedRoles.includes(user.role)) {
      res.status(403).json({
        success: false,
        message: "Access forbidden",
      });
      return;
    }

    next();
  };
}