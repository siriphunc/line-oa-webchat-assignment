import { redirect } from "next/navigation";
import InboxClient from "./inbox-client";
import { getAdminAccess } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const access = await getAdminAccess();
  if (!access.allowed) {
    if (access.status === 503) {
      const message = access.reason === "configuration"
        ? "Admin authentication is not configured. Check the web server environment."
        : "Authentication service is temporarily unavailable.";
      return <main className="auth-unavailable" role="alert">{message}</main>;
    }
    redirect(access.status === 403 ? "/login?error=unauthorized" : "/login");
  }

  return <InboxClient adminLabel={access.user.email ?? "Admin"} />;
}
