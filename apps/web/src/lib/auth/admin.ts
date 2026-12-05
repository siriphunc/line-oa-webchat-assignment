import { classifySessionFailure } from "./auth-errors";
import { isSupabaseAuthConfigurationError } from "@/lib/supabase/config";

export type AdminUser = {
  id: string;
  email?: string;
};

export type AdminAccess =
  | { allowed: true; user: AdminUser }
  | {
      allowed: false;
      status: 401 | 403 | 503;
      error: string;
      reason: "unauthenticated" | "unauthorized" | "configuration" | "unavailable";
    };

export type GetAuthenticatedUser = () => Promise<{
  user: AdminUser | null;
  error?: unknown;
}>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidAdminUserId(value: string | undefined): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export async function getAdminAccess(
  getUser: GetAuthenticatedUser = getSupabaseAuthenticatedUser,
  adminUserId: string | undefined = process.env.ADMIN_USER_ID,
): Promise<AdminAccess> {
  if (!isValidAdminUserId(adminUserId)) {
    return { allowed: false, status: 503, error: "Admin authentication is not configured.", reason: "configuration" };
  }

  let result: Awaited<ReturnType<GetAuthenticatedUser>>;
  try {
    result = await getUser();
  } catch (error) {
    if (isSupabaseAuthConfigurationError(error)) {
      return { allowed: false, status: 503, error: "Supabase Auth is not configured correctly.", reason: "configuration" };
    }
    return { allowed: false, status: 503, error: "Authentication service is unavailable.", reason: "unavailable" };
  }

  if (result.error) {
    const reason = classifySessionFailure(result.error);
    if (reason === "unauthenticated") {
      return { allowed: false, status: 401, error: "Authentication is required.", reason };
    }
    return {
      allowed: false,
      status: 503,
      error: reason === "configuration" ? "Supabase Auth is not configured correctly." : "Authentication service is unavailable.",
      reason,
    };
  }
  if (!result.user) {
    return { allowed: false, status: 401, error: "Authentication is required.", reason: "unauthenticated" };
  }
  if (result.user.id !== adminUserId) {
    return { allowed: false, status: 403, error: "Admin access is required.", reason: "unauthorized" };
  }

  return { allowed: true, user: result.user };
}

export async function withAdminSession(
  handler: (user: AdminUser) => Promise<Response>,
  getUser?: GetAuthenticatedUser,
  adminUserId?: string,
): Promise<Response> {
  const access = await getAdminAccess(getUser, adminUserId);
  if (!access.allowed) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  return handler(access.user);
}

async function getSupabaseAuthenticatedUser(): Promise<{ user: AdminUser | null; error?: unknown }> {
  const { createSupabaseServerClient } = await import("@/lib/supabase/server");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  return { user: data.user, error };
}
