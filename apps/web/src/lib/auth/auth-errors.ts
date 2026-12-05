export type LoginFailure = "configuration" | "unavailable" | "credentials" | "account";

type SupabaseAuthError = {
  code?: unknown;
  name?: unknown;
  status?: unknown;
};

export function classifyLoginFailure(error: unknown): LoginFailure {
  if (typeof error !== "object" || error === null) return "unavailable";
  const { code, name, status } = error as SupabaseAuthError;
  const normalizedCode = typeof code === "string" ? code.toLowerCase() : "";
  const normalizedName = typeof name === "string" ? name : "";
  const httpStatus = typeof status === "number" ? status : undefined;

  if (["invalid_api_key", "no_authorization", "email_provider_disabled"].includes(normalizedCode)) {
    return "configuration";
  }
  if (normalizedCode === "invalid_credentials" || normalizedName === "AuthInvalidCredentialsError") {
    return "credentials";
  }
  if (normalizedName === "AuthRetryableFetchError" || httpStatus === 0 || httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500)) {
    return "unavailable";
  }
  if (httpStatus === 401) return "configuration";
  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) return "account";
  return "unavailable";
}

export function classifySessionFailure(error: unknown): "configuration" | "unavailable" | "unauthenticated" {
  if (typeof error !== "object" || error === null) return "unavailable";
  const { code, name, status } = error as SupabaseAuthError;
  const normalizedCode = typeof code === "string" ? code.toLowerCase() : "";
  const normalizedName = typeof name === "string" ? name : "";
  const httpStatus = typeof status === "number" ? status : undefined;

  if (["invalid_api_key", "no_authorization"].includes(normalizedCode)) return "configuration";
  if (["session_not_found", "session_expired", "bad_jwt"].includes(normalizedCode)
    || normalizedName === "AuthSessionMissingError") return "unauthenticated";
  if (normalizedName === "AuthRetryableFetchError" || httpStatus === 0 || httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500)) {
    return "unavailable";
  }
  if (httpStatus === 401) return "configuration";
  return "unavailable";
}
