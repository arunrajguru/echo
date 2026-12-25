import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { User } from "../src/models/User.js";
import { Persona } from "../src/models/Persona.js";
import * as privyAuthService from "../src/services/privyAuthService.js";

const TEST_APP_ID = "test-privy-app-id";
const TEST_APP_SECRET = "test-privy-app-secret";

describe("Privy Email OTP Backend Auth API", () => {
  const originalAppId = process.env.PRIVY_APP_ID;
  const originalAppSecret = process.env.PRIVY_APP_SECRET;
  let verifySpy: any;

  beforeAll(async () => {
    await connectDatabase();
    process.env.PRIVY_APP_ID = TEST_APP_ID;
    process.env.PRIVY_APP_SECRET = TEST_APP_SECRET;

    verifySpy = vi
      .spyOn(privyAuthService, "verifyPrivyAccessToken")
      .mockImplementation(async (token: string) => {
        if (token === "valid-new-privy-token") {
          return {
            privyUserId: "did:privy:new-user-1",
            email: "newprivy@example.com",
          };
        }
        if (token === "valid-existing-local-verified") {
          return {
            privyUserId: "did:privy:linked-local-1",
            email: "verifiedlocal@example.com",
          };
        }
        if (token === "valid-existing-google") {
          return {
            privyUserId: "did:privy:linked-google-1",
            email: "existinggoogle@example.com",
          };
        }
        if (token === "valid-different-privy-for-same-email") {
          return {
            privyUserId: "did:privy:attacker-did-999",
            email: "verifiedlocal@example.com",
          };
        }
        if (token === "valid-unverified-local") {
          return {
            privyUserId: "did:privy:unverified-1",
            email: "unverifiedlocal@example.com",
          };
        }
        if (token === "no-email-token") {
          throw new privyAuthService.PrivyVerificationError(
            "No verified email address is linked to this Privy account.",
            400
          );
        }
        throw new privyAuthService.PrivyVerificationError(
          "Invalid or expired Privy access token",
          401
        );
      });
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Persona.deleteMany({});
    process.env.PRIVY_APP_ID = TEST_APP_ID;
    process.env.PRIVY_APP_SECRET = TEST_APP_SECRET;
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
    await User.deleteMany({});
    await Persona.deleteMany({});
    await disconnectDatabase();
  });

  it("1. rejects missing access_token with 400", async () => {
    const res = await request(app).post("/api/auth/privy").send({});
    expect(res.status).toBe(400);
  });

  it("2. fails safely with 500 when Privy env vars are missing", async () => {
    delete process.env.PRIVY_APP_ID;
    delete process.env.PRIVY_APP_SECRET;

    const res = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-new-privy-token" });

    expect(res.status).toBe(500);
    expect(res.body.error).toContain("Privy authentication is not configured");
  });

  it("3. rejects invalid Privy access token with 401", async () => {
    const res = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "bad-token" });

    expect(res.status).toBe(401);
    expect(res.body.error).toContain("Invalid or expired Privy access token");
  });

  it("4. rejects Privy account without verified email with 400", async () => {
    const res = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "no-email-token" });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("No verified email");
  });

  it("5. creates a new verified Privy user, returns JWT, sets HttpOnly cookie, and works with /api/auth/me", async () => {
    const res = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-new-privy-token" });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.email).toBe("newprivy@example.com");
    expect(res.body.user.isVerified).toBe(true);
    expect(res.headers["set-cookie"]).toBeDefined();
    expect(res.headers["set-cookie"][0]).toContain("token=");
    expect(res.headers["set-cookie"][0]).toContain("HttpOnly");

    const userInDb = await User.findOne({ email: "newprivy@example.com" });
    expect(userInDb).toBeDefined();
    expect(userInDb?.authProvider).toBe("privy");
    expect(userInDb?.privyId).toBe("did:privy:new-user-1");
    expect(userInDb?.isVerified).toBe(true);

    // Repeat login returns same user without duplicating
    const repeatRes = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-new-privy-token" });
    expect(repeatRes.status).toBe(200);
    expect(repeatRes.body.user.id).toBe(res.body.user.id);
    expect(await User.countDocuments({ email: "newprivy@example.com" })).toBe(1);

    // ECHO JWT works with existing protected endpoint
    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${res.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe("newprivy@example.com");
  });

  it("6. securely links Privy DID to existing verified local user while preserving password, authProvider, _id, and personas", async () => {
    const localUser = new User({
      email: "verifiedlocal@example.com",
      password: "securepassword123",
      authProvider: "local",
      isVerified: true,
    });
    await localUser.save();

    const persona = new Persona({
      userId: localUser._id,
      name: "Mom",
      relationship: "Mother",
    });
    await persona.save();

    const res = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-existing-local-verified" });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe((localUser._id as any).toString());

    const updated = await User.findById(localUser._id);
    expect(updated?.authProvider).toBe("local");
    expect(updated?.privyId).toBe("did:privy:linked-local-1");
    expect(await updated?.comparePassword("securepassword123")).toBe(true);

    // Password login still works
    const pwLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "verifiedlocal@example.com", password: "securepassword123" });
    expect(pwLogin.status).toBe(200);
    expect(pwLogin.body.user.id).toBe((localUser._id as any).toString());

    // Personas remain accessible via Privy-issued ECHO JWT
    const personasRes = await request(app)
      .get("/api/personas")
      .set("Authorization", `Bearer ${res.body.token}`);
    expect(personasRes.status).toBe(200);
    expect(personasRes.body.some((p: any) => p.name === "Mom")).toBe(true);

    // Reject linking a different Privy DID to the same email
    const conflictRes = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-different-privy-for-same-email" });
    expect(conflictRes.status).toBe(409);
  });

  it("7. securely links Privy DID to existing verified Google user without breaking googleId or authProvider", async () => {
    const googleUser = new User({
      email: "existinggoogle@example.com",
      googleId: "google-sub-existing",
      authProvider: "google",
      isVerified: true,
    });
    await googleUser.save();

    const res = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-existing-google" });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe((googleUser._id as any).toString());

    const updated = await User.findById(googleUser._id);
    expect(updated?.authProvider).toBe("google");
    expect(updated?.googleId).toBe("google-sub-existing");
    expect(updated?.privyId).toBe("did:privy:linked-google-1");
  });

  it("8. refuses to silently link Privy DID to an unverified local account (prevents pre-registration takeover)", async () => {
    const unverified = new User({
      email: "unverifiedlocal@example.com",
      password: "attackerpassword123",
      authProvider: "local",
      isVerified: false,
    });
    await unverified.save();

    const res = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-unverified-local" });

    expect(res.status).toBe(409);
    const unchanged = await User.findById(unverified._id);
    expect(unchanged?.privyId).toBeUndefined();
    expect(unchanged?.isVerified).toBe(false);
  });

  it("9. Privy registration sets optional password and supports both Privy OTP and password login without duplicating accounts", async () => {
    verifySpy.mockImplementationOnce(async () => ({
      privyUserId: "did:privy:both-methods-1",
      email: "bothmethods@example.com",
    }));

    const regRes = await request(app).post("/api/auth/register").send({
      access_token: "valid-both-methods",
      password: "strongpassword123",
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.token).toBeDefined();

    // Password login works
    const pwRes = await request(app).post("/api/auth/login").send({
      email: "bothmethods@example.com",
      password: "strongpassword123",
    });
    expect(pwRes.status).toBe(200);
    expect(pwRes.body.user.id).toBe(regRes.body.user.id);

    // Privy OTP login returns exact same user (no duplicate)
    verifySpy.mockImplementationOnce(async () => ({
      privyUserId: "did:privy:both-methods-1",
      email: "bothmethods@example.com",
    }));
    const privyRes = await request(app)
      .post("/api/auth/privy")
      .send({ access_token: "valid-both-methods" });
    expect(privyRes.status).toBe(200);
    expect(privyRes.body.user.id).toBe(regRes.body.user.id);
    expect(await User.countDocuments({ email: "bothmethods@example.com" })).toBe(1);
  });
});
