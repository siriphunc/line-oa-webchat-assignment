import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyLoginFailure, classifySessionFailure } from "../src/lib/auth/auth-errors.js";
import { getSupabaseAuthConfig, SupabaseAuthConfigurationError } from "../src/lib/supabase/config.js";

describe("Supabase Auth failure classification", () => {
  it("distinguishes invalid credentials, bad configuration, outages, and account rejection", () => {
    assert.equal(classifyLoginFailure({ code: "invalid_credentials", status: 400 }), "credentials");
    assert.equal(classifyLoginFailure({ code: "invalid_api_key", status: 401 }), "configuration");
    assert.equal(classifyLoginFailure({ name: "AuthRetryableFetchError", status: 0 }), "unavailable");
    assert.equal(classifyLoginFailure({ code: "email_not_confirmed", status: 400 }), "account");
  });

  it("distinguishes missing sessions, invalid API configuration, and service outages", () => {
    assert.equal(classifySessionFailure({ name: "AuthSessionMissingError" }), "unauthenticated");
    assert.equal(classifySessionFailure({ code: "invalid_api_key", status: 401 }), "configuration");
    assert.equal(classifySessionFailure({ status: 401 }), "configuration");
    assert.equal(classifySessionFailure({ name: "AuthRetryableFetchError", status: 503 }), "unavailable");
  });
});

describe("Supabase Auth environment validation", () => {
  it("requires the server URL and publishable key without exposing either value", () => {
    assert.throws(
      () => getSupabaseAuthConfig({}),
      (error: unknown) => error instanceof SupabaseAuthConfigurationError,
    );
  });

  it("accepts an HTTP local Supabase URL and a configured publishable key", () => {
    const config = getSupabaseAuthConfig({
      SUPABASE_URL: "http://localhost:54321",
      SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    });
    assert.deepEqual(config, {
      url: "http://localhost:54321",
      publishableKey: "test-publishable-key",
    });
  });

  it("rejects malformed Supabase URLs", () => {
    assert.throws(
      () => getSupabaseAuthConfig({
        SUPABASE_URL: "not-a-url",
        SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
      }),
      (error: unknown) => error instanceof SupabaseAuthConfigurationError,
    );
  });
});
