import { User } from "../../src/models/User.js";
import { generateToken } from "../../src/middleware/auth.js";

export interface TestAuthUser {
  id: string;
  email: string;
  token: string;
}

/**
 * Test-only fixture helper that creates a verified user directly in the
 * isolated test database and signs a session JWT using the real middleware.
 * Does not modify or bypass production authentication routes.
 */
export async function createTestAuthUser(options: {
  email: string;
  password?: string;
  name?: string;
}): Promise<TestAuthUser> {
  const normalizedEmail = options.email.trim().toLowerCase();
  const user = new User({
    email: normalizedEmail,
    password: options.password || "Password123!",
    name: options.name,
    authProvider: "local",
    isVerified: true,
  });
  await user.save();

  const id = (user._id as any).toString();
  const token = generateToken({ id, email: user.email });
  return { id, email: user.email, token };
}
