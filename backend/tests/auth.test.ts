import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { User } from "../src/models/User.js";
import * as privyAuthService from "../src/services/privyAuthService.js";

const TEST_PRIVY_APP_ID = "test-privy-app-id";
const TEST_PRIVY_APP_SECRET = "test-privy-app-secret";

beforeAll(async () => {
  await connectDatabase();
});

afterAll(async () => {
  await User.deleteMany({});
  await disconnectDatabase();
});

describe("Auth API (Password Login, Privy Registration, Session & Logout)", () => {
  const existingLocalUser = {
    email: "existinglocal@example.com",
    password: "password123",
  };
  const originalAppId = process.env.PRIVY_APP_ID;
  const originalAppSecret = process.env.PRIVY_APP_SECRET;
  let verifySpy: any;

  beforeAll(async () => {
    process.env.PRIVY_APP_ID = TEST_PRIVY_APP_ID;
    process.env.PRIVY_APP_SECRET = TEST_PRIVY_APP_SECRET;

    verifySpy = vi
      .spyOn(privyAuthService, "verifyPrivyAccessToken")
      .mockImplementation(async (token: string) => {
        if (token === "valid-register-token") {
          return {
            privyUserId: "did:privy:reg-user-1",
            email: "newprivyreg@example.com",
          };
        }
        if (token === "valid-duplicate-email-token") {
          return {
            privyUserId: "did:privy:dup-user-1",
            email: existingLocalUser.email,
          };
        }
        throw new privyAuthService.PrivyVerificationError(
          "Invalid or expired Privy access token",
          401
        );
      });
  });

  beforeEach(async () => {
    await User.deleteMany({});
    process.env.PRIVY_APP_ID = TEST_PRIVY_APP_ID;
    process.env.PRIVY_APP_SECRET = TEST_PRIVY_APP_SECRET;

    await new User({
      email: existingLocalUser.email,
      password: existingLocalUser.password,
      authProvider: "local",
      isVerified: true,
    }).save();
  });

  afterAll(async () => {
    if (verifySpy) verifySpy.mockRestore();
    if (originalAppId !== undefined) {
      process.env.PRIVY_APP_ID = originalAppId;
    } else {
      delete process.env.PRIVY_APP_ID;
    }
    if (originalAppSecret !== undefined) {
      process.env.PRIVY_APP_SECRET = originalAppSecret;
    } else {
      delete process.env.PRIVY_APP_SECRET;
    }
  });

  it("should reject password-only registration without a Privy access token", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: "unverified@example.com", password: "password123" });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("access_token");
    expect(await User.findOne({ email: "unverified@example.com" })).toBeNull();
  });

  it("should confirm legacy Resend OTP endpoints are removed", async () => {
    const verifyRes = await request(app)
      .post("/api/auth/verify-otp")
      .send({ email: existingLocalUser.email, otp: "123456" });
    expect(verifyRes.status).toBe(404);

    const resendRes = await request(app)
      .post("/api/auth/resend-otp")
      .send({ email: existingLocalUser.email });
    expect(resendRes.status).toBe(404);
  });

  it("should register a new user using Privy Email OTP identity and issue JWT + HttpOnly cookie", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({
        access_token: "valid-register-token",
        email: "newprivyreg@example.com",
      });

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe("newprivyreg@example.com");
    expect(res.body.user.isVerified).toBe(true);
    expect(res.body.token).toBeDefined();
    expect(res.headers["set-cookie"]).toBeDefined();
    expect(res.headers["set-cookie"][0]).toContain("token=");
    expect(res.headers["set-cookie"][0]).toContain("HttpOnly");

    const userInDb = await User.findOne({ email: "newprivyreg@example.com" });
    expect(userInDb?.authProvider).toBe("privy");
    expect(userInDb?.privyId).toBe("did:privy:reg-user-1");
  });

  it("should reject duplicate registration with an existing verified email", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ access_token: "valid-duplicate-email-token" });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("already exists");
  });

  it("should reject registration when supplied email does not match verified Privy email", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({
        access_token: "valid-register-token",
        email: "spoofed@example.com",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("does not match");
  });

  it("should preserve password login for existing local users", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send(existingLocalUser);

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.email).toBe(existingLocalUser.email);
    expect(res.headers["set-cookie"]).toBeDefined();
    expect(res.headers["set-cookie"][0]).toContain("HttpOnly");
  });

  it("should reject invalid login credentials", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: existingLocalUser.email, password: "wrongpassword" });

    expect(res.status).toBe(401);
  });

  it("should persist session via Bearer token and HTTP-only cookie, and clear cookie on logout", async () => {
    const agent = request.agent(app);
    const loginRes = await agent
      .post("/api/auth/login")
      .send(existingLocalUser);

    expect(loginRes.status).toBe(200);
    const token = loginRes.body.token;
    const rawCookie = loginRes.headers["set-cookie"][0].split(";")[0];

    // 1. Session works with Bearer token
    const meBearer = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`);
    expect(meBearer.status).toBe(200);
    expect(meBearer.body.user.email).toBe(existingLocalUser.email);

    // 2. Session persists with HTTP-only cookie alone
    const meCookie = await request(app)
      .get("/api/auth/me")
      .set("Cookie", [rawCookie]);
    expect(meCookie.status).toBe(200);
    expect(meCookie.body.user.email).toBe(existingLocalUser.email);

    // 3. Logout clears cookie
    const logoutRes = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", [rawCookie]);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers["set-cookie"]).toBeDefined();
    expect(logoutRes.headers["set-cookie"][0]).toContain("token=;");
  });

  it("should reject /api/auth/me without token or cookie", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
  });

  it("should reject /api/auth/me with invalid token", async () => {
    const res = await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(res.status).toBe(401);
  });

  it("should strip legacy otpHash/otpExpiresAt fields from JSON responses", async () => {
    const userInDb = await User.findOne({ email: existingLocalUser.email });
    expect(userInDb).toBeTruthy();
    await User.collection.updateOne(
      { _id: userInDb!._id },
      { $set: { otpHash: "legacy-hash", otpExpiresAt: new Date() } }
    );

    const reloaded = await User.findById(userInDb!._id);
    const json = reloaded!.toJSON();
    expect((json as any).otpHash).toBeUndefined();
    expect((json as any).otpExpiresAt).toBeUndefined();
    expect((json as any).password).toBeUndefined();
  });
});

describe("Google OAuth API", () => {
  const originalClientId = process.env.GOOGLE_CLIENT_ID;
  let verifySpy: any;

  beforeAll(async () => {
    process.env.GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";
    const { OAuth2Client } = await import("google-auth-library");
    verifySpy = vi.spyOn(OAuth2Client.prototype, "verifyIdToken").mockImplementation(async (options: any) => {
      const { idToken } = options;
      if (idToken === "valid-new-token" || idToken === "valid-existing-token") {
        return {
          getPayload: () => ({
            sub: "google-sub-12345",
            email: "newgoogleuser@example.com",
            name: "New Google User",
          }),
        } as any;
      }
      if (idToken === "conflict-local-token") {
        return {
          getPayload: () => ({
            sub: "google-sub-99999",
            email: "existinglocal@example.com",
            name: "Conflict User",
          }),
        } as any;
      }
      throw new Error("Invalid token signature");
    });
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await new User({
      email: "existinglocal@example.com",
      password: "password123",
      authProvider: "local",
      isVerified: true,
    }).save();
  });

  afterAll(() => {
    if (verifySpy) verifySpy.mockRestore();
    if (originalClientId) {
      process.env.GOOGLE_CLIENT_ID = originalClientId;
    } else {
      delete process.env.GOOGLE_CLIENT_ID;
    }
  });

  it("1. should reject missing id_token with 400", async () => {
    const res = await request(app).post("/api/auth/google").send({});
    expect(res.status).toBe(400);
  });

  it("2. should reject invalid Google token with 401", async () => {
    const res = await request(app)
      .post("/api/auth/google")
      .send({ id_token: "invalid-token" });

    expect(res.status).toBe(401);
    expect(res.body.error).toContain("Invalid Google token");
  });

  it("3. should create new Google user, verify, issue JWT and HttpOnly cookie", async () => {
    const res = await request(app)
      .post("/api/auth/google")
      .send({ id_token: "valid-new-token" });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe("newgoogleuser@example.com");
    expect(res.body.token).toBeDefined();
    expect(res.headers["set-cookie"]).toBeDefined();
    expect(res.headers["set-cookie"][0]).toContain("HttpOnly");

    const userInDb = await User.findOne({ email: "newgoogleuser@example.com" });
    expect(userInDb?.isVerified).toBe(true);
    expect(userInDb?.authProvider).toBe("google");
    expect(userInDb?.googleId).toBe("google-sub-12345");
  });

  it("4. existing Google user can log in without duplicating user", async () => {
    await request(app)
      .post("/api/auth/google")
      .send({ id_token: "valid-new-token" });
    const countBefore = await User.countDocuments({ email: "newgoogleuser@example.com" });

    const res = await request(app)
      .post("/api/auth/google")
      .send({ id_token: "valid-existing-token" });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    const countAfter = await User.countDocuments({ email: "newgoogleuser@example.com" });
    expect(countAfter).toBe(countBefore);
  });

  it("5. existing local account with same email should not be silently overwritten", async () => {
    const res = await request(app)
      .post("/api/auth/google")
      .send({ id_token: "conflict-local-token" });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("already exists using password authentication");

    const localUserAfter = await User.findOne({ email: "existinglocal@example.com" });
    expect(localUserAfter?.authProvider).toBe("local");
    expect(localUserAfter?.googleId).toBeUndefined();
  });

  it("6. missing GOOGLE_CLIENT_ID should fail safely with 500", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    const res = await request(app)
      .post("/api/auth/google")
      .send({ id_token: "valid-new-token" });

    expect(res.status).toBe(500);
    expect(res.body.error).toContain("Google authentication is not configured");
    process.env.GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";
  });
});
