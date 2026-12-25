import { Router, Request, Response } from "express";
import { z } from "zod";
import { OAuth2Client } from "google-auth-library";
import { User } from "../models/User.js";
import { generateToken, requireAuth, AuthRequest } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import {
  isPrivyConfigured,
  verifyPrivyAccessToken,
  PrivyConfigError,
  PrivyVerificationError,
} from "../services/privyAuthService.js";

const router = Router();

const LoginSchema = z.object({
  email: z.string().email("Please provide a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

const RegisterSchema = z.object({
  access_token: z.string().min(1, "Privy access token is required to register"),
  email: z.string().email("Please provide a valid email").optional(),
  password: z.string().min(8, "Password must be at least 8 characters").optional(),
});

const GoogleAuthSchema = z.object({
  id_token: z.string().min(1, "Google ID token is required"),
});

const PrivyAuthSchema = z.object({
  access_token: z.string().min(1, "Privy access token is required"),
});

function setAuthCookie(res: Response, token: string): void {
  res.cookie("token", token, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function serializeUser(user: any) {
  return {
    id: (user._id as any).toString(),
    email: user.email,
    isVerified: user.isVerified,
    createdAt: user.createdAt,
  };
}

// POST /api/auth/register — Privy Email OTP is the sole source of truth for new email registrations
router.post("/register", validateBody(RegisterSchema), async (req: Request, res: Response): Promise<void> => {
  try {
    const { access_token, email: suppliedEmail, password } = req.body;

    if (!isPrivyConfigured()) {
      res.status(500).json({ error: "Privy authentication is not configured on the server." });
      return;
    }

    let identity;
    try {
      identity = await verifyPrivyAccessToken(access_token);
    } catch (err: any) {
      if (err instanceof PrivyConfigError) {
        res.status(500).json({ error: err.message });
        return;
      }
      if (err instanceof PrivyVerificationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(401).json({ error: "Invalid or expired Privy access token" });
      return;
    }

    const { privyUserId, email } = identity;

    if (suppliedEmail && suppliedEmail.trim().toLowerCase() !== email) {
      res.status(400).json({ error: "Email does not match the verified Privy identity." });
      return;
    }

    const existingUser = await User.findOne({
      $or: [{ privyId: privyUserId }, { email }],
    });
    if (existingUser) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }

    const user = new User({
      email,
      privyId: privyUserId,
      authProvider: "privy",
      isVerified: true,
      ...(password ? { password } : {}),
    });
    await user.save();

    const token = generateToken({ id: (user._id as any).toString(), email: user.email });
    setAuthCookie(res, token);

    res.status(201).json({
      user: serializeUser(user),
      token,
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    res.status(500).json({ error: err.message || "Failed to register user" });
  }
});

// POST /api/auth/login — Preserved password login for existing users
router.post("/login", validateBody(LoginSchema), async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const token = generateToken({ id: (user._id as any).toString(), email: user.email });
    setAuthCookie(res, token);

    res.status(200).json({
      user: serializeUser(user),
      token,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to login" });
  }
});

// POST /api/auth/google — Preserved Google OAuth authentication
router.post("/google", validateBody(GoogleAuthSchema), async (req: Request, res: Response): Promise<void> => {
  try {
    const { id_token } = req.body;

    const googleClientId = process.env.GOOGLE_CLIENT_ID;
    if (!googleClientId) {
      res.status(500).json({ error: "Google authentication is not configured on the server." });
      return;
    }

    let payload: any;
    try {
      const client = new OAuth2Client(googleClientId);
      const ticket = await client.verifyIdToken({
        idToken: id_token,
        audience: googleClientId,
      });
      payload = ticket.getPayload();
    } catch {
      res.status(401).json({ error: "Invalid Google token" });
      return;
    }

    if (!payload || !payload.sub || !payload.email) {
      res.status(401).json({ error: "Invalid Google token payload" });
      return;
    }

    const googleId = payload.sub;
    const email = payload.email.toLowerCase();
    const name = payload.name;

    let user = await User.findOne({
      $or: [{ googleId }, { email }],
    });

    if (user) {
      if (user.authProvider !== "google") {
        res.status(409).json({
          error: "An account with this email already exists using password authentication. Account linking is not supported.",
        });
        return;
      }

      if (!user.googleId) {
        user.googleId = googleId;
        await user.save();
      }
    } else {
      user = new User({
        email,
        googleId,
        name: name || undefined,
        authProvider: "google",
        isVerified: true,
      });
      await user.save();
    }

    const token = generateToken({ id: (user._id as any).toString(), email: user.email });
    setAuthCookie(res, token);

    res.status(200).json({
      user: serializeUser(user),
      token,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to authenticate with Google" });
  }
});

// POST /api/auth/privy — Privy Email OTP login & secure association with existing verified accounts
router.post("/privy", validateBody(PrivyAuthSchema), async (req: Request, res: Response): Promise<void> => {
  try {
    const { access_token } = req.body;

    if (!isPrivyConfigured()) {
      res.status(500).json({ error: "Privy authentication is not configured on the server." });
      return;
    }

    let identity;
    try {
      identity = await verifyPrivyAccessToken(access_token);
    } catch (err: any) {
      if (err instanceof PrivyConfigError) {
        res.status(500).json({ error: err.message });
        return;
      }
      if (err instanceof PrivyVerificationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(401).json({ error: "Invalid or expired Privy access token" });
      return;
    }

    const { privyUserId, email } = identity;

    // 1. Check if a user is already securely bound to this Privy DID
    let user = await User.findOne({ privyId: privyUserId });

    if (!user) {
      // 2. Otherwise check for an existing account with this verified email
      const existingByEmail = await User.findOne({ email });

      if (existingByEmail) {
        if (existingByEmail.privyId && existingByEmail.privyId !== privyUserId) {
          res.status(409).json({
            error: "This email is already linked to a different Privy identity.",
          });
          return;
        }

        if (!existingByEmail.isVerified) {
          res.status(409).json({
            error: "An unverified account with this email already exists. Please sign in with your password or contact support.",
          });
          return;
        }

        // Securely link Privy DID to existing verified account while preserving
        // authProvider, password/googleId, MongoDB _id, and all user data.
        existingByEmail.privyId = privyUserId;
        await existingByEmail.save();
        user = existingByEmail;
      } else {
        // 3. Create new Privy-authenticated user
        user = new User({
          email,
          privyId: privyUserId,
          authProvider: "privy",
          isVerified: true,
        });
        await user.save();
      }
    }

    const token = generateToken({ id: (user._id as any).toString(), email: user.email });
    setAuthCookie(res, token);

    res.status(200).json({
      user: serializeUser(user),
      token,
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      res.status(409).json({ error: "An account with this email or Privy identity already exists." });
      return;
    }
    res.status(500).json({ error: err.message || "Failed to authenticate with Privy" });
  }
});

// POST /api/auth/logout
router.post("/logout", (req: Request, res: Response): void => {
  res.clearCookie("token", {
    httpOnly: true,
    secure: true,
    sameSite: "none",
  });
  res.status(200).json({ message: "Successfully logged out" });
});

// GET /api/auth/me
router.get("/me", requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const user = await User.findById(req.user?.id);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.status(200).json({
      user: serializeUser(user),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to fetch user profile" });
  }
});

export default router;
