import { DEMO_MODE } from "@/lib/demo";

export const roleAccess: Record<string, string[]> = {
  ADMIN: [
    "/", "/projects", "/tasks", "/jobcards", "/inspections", "/tickets",
    "/customers", "/customer-onboarding", "/staff", "/hr", "/payslips",
    "/documents", "/inventory", "/finance", "/sales-pipeline", "/my-portal",
    "/meeting-ai", "/traxx", "/settings", "/salary-advice", "/my-work",
    "/my-performance", "/performance-settings", "/reviews",
  ],
  MANAGER: [
    "/", "/projects", "/tasks", "/jobcards", "/inspections", "/tickets",
    "/customers", "/customer-onboarding", "/staff", "/hr", "/payslips", "/documents",
    "/inventory", "/finance", "/sales-pipeline", "/my-portal", "/meeting-ai",
    "/traxx", "/salary-advice", "/my-work", "/my-performance", "/reviews",
  ],
  TECHNICIAN: [
    "/", "/tasks", "/jobcards", "/inspections", "/tickets", "/customers",
    "/documents", "/inventory", "/my-portal", "/salary-advice", "/my-work", "/my-performance", "/reviews",
  ],
  STAFF: [
    "/", "/tasks", "/tickets", "/documents", "/hr", "/my-portal", "/salary-advice", "/my-work",
    "/my-performance", "/reviews",
  ],
  // On the demo site the read-only login can look at every module (it still can't change anything:
  // the database refuses VIEWER writes). Settings stays closed so nobody can change the shared login.
  VIEWER: DEMO_MODE
    ? [
        "/", "/projects", "/tasks", "/jobcards", "/inspections", "/tickets", "/customers", "/customer-onboarding",
        "/staff", "/hr", "/documents", "/inventory", "/finance", "/sales-pipeline", "/meeting-ai", "/traxx",
        "/reviews",
      ]
    : ["/", "/projects", "/tasks", "/jobcards", "/customers", "/finance"],
  CLIENT: ["/portal"],
};

/** Where someone lands after signing in, and where they're sent from pages their role can't open. */
export function homeFor(role: string): string {
  return role === "CLIENT" ? "/portal" : "/";
}

export function canAccessRoute(role: string, path: string): boolean {
  const allowed = roleAccess[role];
  if (!allowed) return false;
  return allowed.some(
    (route) => route === path || (route !== "/" && path.startsWith(route))
  );
}
