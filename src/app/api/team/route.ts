import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/team";

export type TeamMember = {
  id: string | null;
  email: string;
  name: string;
  role: string;
  department: string | null;
  /** "no-login": added as an employee without a sign-in invitation (yet). */
  status: "active" | "invited" | "no-login" | "deactivated";
  job_title: string | null;
};

/** Everyone with a profile plus invitations nobody has accepted yet. Admin only. */
export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ ok: false, error: "Only administrators can view the team." }, { status: 403 });
  }

  let db;
  try {
    db = createAdminClient();
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }

  const [profiles, invitations] = await Promise.all([
    // Client users are managed per customer on the Customers page.
    // Demo people (is_demo) belong to the demo logins' separate dataset, never the real team.
    db.from("profiles").select("id, email, name, role, department, job_title, is_active, clerk_user_id").neq("role", "CLIENT").eq("is_demo", false).order("name"),
    db.from("invitations").select("email, name, role, department, job_title").neq("role", "CLIENT"),
  ]);
  if (profiles.error) return NextResponse.json({ ok: false, error: profiles.error.message }, { status: 500 });

  // Someone is active once their profile is linked to a Clerk account (their first sign-in).
  const invitedEmails = new Set((invitations.data ?? []).map((i) => i.email));
  const members: TeamMember[] = (profiles.data ?? []).map((p) => ({
    id: p.id,
    email: p.email,
    name: p.name,
    role: p.role,
    department: p.department,
    job_title: p.job_title,
    status: !p.is_active ? "deactivated" : p.clerk_user_id ? "active" : invitedEmails.has(p.email) ? "invited" : "no-login",
  }));

  const known = new Set(members.map((m) => m.email));
  // Hide invitations for emails that already belong to a client user.
  const { data: clients } = await db.from("profiles").select("email").eq("role", "CLIENT");
  for (const c of clients ?? []) known.add(c.email);
  for (const inv of invitations.data ?? []) {
    if (!known.has(inv.email)) {
      members.push({ id: null, email: inv.email, name: inv.name, role: inv.role, department: inv.department, job_title: inv.job_title, status: "invited" });
    }
  }

  return NextResponse.json({ ok: true, members });
}
