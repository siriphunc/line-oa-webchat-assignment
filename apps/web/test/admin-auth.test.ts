import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getAdminAccess, withAdminSession } from "../src/lib/auth/admin.js";
import { SupabaseAuthConfigurationError } from "../src/lib/supabase/config.js";

const adminUserId = "4b8c5f9e-7a4b-4d5c-a76c-263bcb0c1f45";
const otherUserId = "8dbb3a4b-98a7-4f46-82c4-7f67b56b43aa";

describe("Admin session authorization", () => {
  it("returns 401 for an unauthenticated request without calling the protected handler", async () => {
    let handlerCalled = false;
    const response = await withAdminSession(
      async () => {
        handlerCalled = true;
        return new Response("proxy called", { status: 200 });
      },
      async () => ({ user: null }),
      adminUserId,
    );

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Authentication is required." });
    assert.equal(handlerCalled, false);
  });

  it("allows the configured admin and invokes the protected handler", async () => {
    let handlerCalled = false;
    const response = await withAdminSession(
      async (user) => {
        handlerCalled = true;
        assert.equal(user.id, adminUserId);
        return new Response("proxy called", { status: 200 });
      },
      async () => ({ user: { id: adminUserId, email: "admin@example.test" } }),
      adminUserId,
    );

    assert.equal(response.status, 200);
    assert.equal(await response.text(), "proxy called");
    assert.equal(handlerCalled, true);
  });

  it("returns 403 for an authenticated non-admin without calling the protected handler", async () => {
    let handlerCalled = false;
    const response = await withAdminSession(
      async () => {
        handlerCalled = true;
        return new Response("proxy called", { status: 200 });
      },
      async () => ({ user: { id: otherUserId } }),
      adminUserId,
    );

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "Admin access is required." });
    assert.equal(handlerCalled, false);
  });

  it("fails closed when ADMIN_USER_ID is missing or malformed", async () => {
    let userLookupCalled = false;
    const result = await getAdminAccess(async () => {
      userLookupCalled = true;
      return { user: { id: adminUserId } };
    }, "not-a-uuid");

    assert.deepEqual(result, {
      allowed: false,
      status: 503,
      error: "Admin authentication is not configured.",
      reason: "configuration",
    });
    assert.equal(userLookupCalled, false);
  });

  it("distinguishes a Supabase configuration failure from a service outage", async () => {
    const configFailure = await getAdminAccess(async () => {
      throw new SupabaseAuthConfigurationError();
    }, adminUserId);
    assert.equal(configFailure.allowed, false);
    if (!configFailure.allowed) {
      assert.equal(configFailure.status, 503);
      assert.equal(configFailure.reason, "configuration");
    }

    const unavailable = await getAdminAccess(async () => {
      throw new Error("network failure");
    }, adminUserId);
    assert.equal(unavailable.allowed, false);
    if (!unavailable.allowed) {
      assert.equal(unavailable.status, 503);
      assert.equal(unavailable.reason, "unavailable");
    }
  });
});
