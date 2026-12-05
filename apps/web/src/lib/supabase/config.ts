export type SupabaseAuthConfig = {
  url: string;
  publishableKey: string;
};

export class SupabaseAuthConfigurationError extends Error {
  constructor() {
    super("Supabase Auth server configuration is missing or invalid.");
    this.name = "SupabaseAuthConfigurationError";
  }
}

export function getSupabaseAuthConfig(
  env: Record<string, string | undefined> = process.env,
): SupabaseAuthConfig {
  const url = env.SUPABASE_URL?.trim();
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) throw new SupabaseAuthConfigurationError();

  try {
    const parsedUrl = new URL(url);
    if (!parsedUrl.hostname || (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:")) {
      throw new Error("Invalid Supabase URL.");
    }
  } catch {
    throw new SupabaseAuthConfigurationError();
  }

  return { url, publishableKey };
}

export function isSupabaseAuthConfigurationError(error: unknown): boolean {
  return error instanceof SupabaseAuthConfigurationError
    || (typeof error === "object" && error !== null && "name" in error
      && error.name === "SupabaseAuthConfigurationError");
}
