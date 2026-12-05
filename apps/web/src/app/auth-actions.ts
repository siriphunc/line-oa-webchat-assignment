"use server";

import { redirect } from "next/navigation";
import { isValidAdminUserId } from "@/lib/auth/admin";
import { classifyLoginFailure } from "@/lib/auth/auth-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAuthConfig, isSupabaseAuthConfigurationError } from "@/lib/supabase/config";

export async function loginAction(formData: FormData): Promise<void> {
  const emailValue = formData.get("email");
  const passwordValue = formData.get("password");
  const email = typeof emailValue === "string" ? emailValue.trim() : "";
  const password = typeof passwordValue === "string" ? passwordValue : "";
  const adminUserId = process.env.ADMIN_USER_ID;

  if (!isValidAdminUserId(adminUserId)) redirect("/login?error=config");
  try {
    getSupabaseAuthConfig();
  } catch {
    redirect("/login?error=config");
  }
  if (!email || email.length > 320 || !password || password.length > 1024) {
    redirect("/login?error=credentials");
  }

  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch (error) {
    redirect(isSupabaseAuthConfigurationError(error) ? "/login?error=config" : "/login?error=unavailable");
  }

  let result;
  try {
    result = await supabase.auth.signInWithPassword({ email, password });
  } catch {
    redirect("/login?error=unavailable");
  }

  if (result.error) redirect(`/login?error=${classifyLoginFailure(result.error)}`);
  if (!result.data.user) redirect("/login?error=unavailable");
  if (result.data.user.id !== adminUserId) {
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // Protected page and API guards still reject this non-admin session.
    }
    redirect("/login?error=unauthorized");
  }

  redirect("/");
}

export async function logoutAction(): Promise<void> {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut({ scope: "local" });
  } finally {
    redirect("/login");
  }
}
