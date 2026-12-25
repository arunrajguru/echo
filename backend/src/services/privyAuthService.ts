import crypto from "crypto";
import { PrivyClient } from "@privy-io/node";

export interface VerifiedPrivyIdentity {
  privyUserId: string;
  email: string;
}

export class PrivyConfigError extends Error {
  status = 500;
  constructor(message = "Privy authentication is not configured on the server.") {
    super(message);
    this.name = "PrivyConfigError";
  }
}

export class PrivyVerificationError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "PrivyVerificationError";
    this.status = status;
  }
}

function isPlaceholder(value?: string): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  return (
    !trimmed ||
    trimmed.startsWith("your_") ||
    trimmed.includes("placeholder")
  );
}

export function isPrivyConfigured(): boolean {
  return (
    !isPlaceholder(process.env.PRIVY_APP_ID) &&
    !isPlaceholder(process.env.PRIVY_APP_SECRET)
  );
}

let cachedClient: PrivyClient | null = null;
let cachedCacheKey = "";

export function getPrivyClient(): PrivyClient {
  const appId = process.env.PRIVY_APP_ID?.trim() || "";
  const appSecret = process.env.PRIVY_APP_SECRET?.trim() || "";
  const jwtVerificationKey = process.env.PRIVY_VERIFICATION_KEY?.trim() || "";

  if (isPlaceholder(appId) || isPlaceholder(appSecret)) {
    throw new PrivyConfigError();
  }

  const secretHash = crypto.createHash("sha256").update(appSecret).digest("hex");
  const cacheKey = `${appId}:${secretHash}:${jwtVerificationKey}`;
  if (!cachedClient || cachedCacheKey !== cacheKey) {
    cachedClient = new PrivyClient({
      appId,
      appSecret,
      ...(jwtVerificationKey ? { jwtVerificationKey } : {}),
    });
    cachedCacheKey = cacheKey;
  }

  return cachedClient;
}

export async function verifyPrivyAccessToken(
  accessToken: string
): Promise<VerifiedPrivyIdentity> {
  const appId = process.env.PRIVY_APP_ID?.trim() || "";
  const client = getPrivyClient();

  let claims;
  try {
    claims = await client.utils().auth().verifyAccessToken(accessToken);
  } catch {
    throw new PrivyVerificationError("Invalid or expired Privy access token", 401);
  }

  if (!claims || !claims.user_id || claims.app_id !== appId) {
    throw new PrivyVerificationError("Invalid Privy access token claims", 401);
  }

  let privyUser;
  try {
    privyUser = await client.users()._get(claims.user_id);
  } catch {
    throw new PrivyVerificationError("Failed to retrieve verified Privy user", 401);
  }

  const linkedAccounts = Array.isArray(privyUser?.linked_accounts)
    ? privyUser.linked_accounts
    : [];

  const emailAccount = linkedAccounts.find(
    (account): account is Extract<(typeof linkedAccounts)[number], { type: "email" }> =>
      account.type === "email" &&
      typeof account.address === "string" &&
      account.address.trim().length > 0 &&
      (Boolean(account.verified_at) || Boolean(account.latest_verified_at))
  );

  if (!emailAccount) {
    throw new PrivyVerificationError(
      "No verified email address is linked to this Privy account.",
      400
    );
  }

  return {
    privyUserId: claims.user_id,
    email: emailAccount.address.trim().toLowerCase(),
  };
}
