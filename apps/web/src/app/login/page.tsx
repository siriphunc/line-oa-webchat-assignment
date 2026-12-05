import { redirect } from "next/navigation";
import { loginAction } from "@/app/auth-actions";
import { getAdminAccess } from "@/lib/auth/admin";

type LoginPageProps = {
  searchParams: Promise<{ error?: string }>;
};

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const access = await getAdminAccess();
  if (access.allowed) redirect("/");

  const { error } = await searchParams;
  const configurationError = access.reason === "configuration" || error === "config";
  let message: string | null = null;
  if (configurationError) {
    message = "Admin sign-in is not configured. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and ADMIN_USER_ID on the web server.";
  } else if (access.reason === "unavailable" || error === "unavailable") {
    message = "The authentication service is temporarily unavailable. Please try again shortly.";
  } else if (access.reason === "unauthorized" || error === "unauthorized") {
    message = "This account is authenticated but is not the configured administrator.";
  } else if (error === "credentials") {
    message = "The email or password is incorrect.";
  } else if (error === "account") {
    message = "Sign-in was rejected. Confirm the account email and check its Supabase Auth status.";
  }

  return (
    <main className="login-shell">
      <section className="login-card" aria-labelledby="login-title">
        <div className="brand-lockup login-brand">
          <span className="brand-mark"><span /><span /><span /><span /></span>
          <span className="brand-name">Robolingo <strong>Chat</strong></span>
        </div>
        <p className="login-eyebrow">ADMIN WORKSPACE</p>
        <h1 id="login-title">Welcome back</h1>
        <p className="login-description">Sign in to manage your LINE conversations.</p>
        <form action={loginAction} className="login-form">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="username" required maxLength={320} />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={1024} />
          {message && <p className="login-error" role="alert">{message}</p>}
          <button type="submit" className="login-submit" disabled={configurationError}>
            Sign in
          </button>
        </form>
        <p className="login-footnote">Access is limited to the configured administrator.</p>
      </section>
    </main>
  );
}
