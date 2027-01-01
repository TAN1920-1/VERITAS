import { request } from "@playwright/test";

const API_URL = process.env.E2E_API_URL ?? "http://localhost:8000";
// POST /demo/seed requires the faculty role (see apps/api/app/routers/demo.py),
// so the seed step authenticates with the demo faculty account.
const SEED_EMAIL = "faculty@university.edu";
const SEED_PASSWORD = "Faculty@12345";

/**
 * Seeds the demo environment once before the suite runs. The seed endpoint is
 * idempotent, so repeated runs never create duplicates.
 */
export default async function globalSetup(): Promise<void> {
  const ctx = await request.newContext({ baseURL: API_URL, timeout: 15_000 });
  try {
    const login = await ctx.post("/auth/login", {
      data: { email: SEED_EMAIL, password: SEED_PASSWORD },
    });
    if (!login.ok()) {
      throw new Error(
        `E2E globalSetup: faculty login failed (${login.status()}). Is the API reachable at ${API_URL}?`
      );
    }
    const { access_token } = (await login.json()) as { access_token: string };

    const seed = await ctx.post("/demo/seed", {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!seed.ok()) {
      throw new Error(
        `E2E globalSetup: demo seed failed (${seed.status()}): ${await seed.text()}`
      );
    }
  } finally {
    await ctx.dispose();
  }
}
