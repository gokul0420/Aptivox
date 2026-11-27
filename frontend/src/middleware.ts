import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = ["/login", "/register", "/verify", "/check-email"];
const HOME: Record<string, string> = { admin: "/admin", reviewer: "/reviewer", candidate: "/candidate" };

interface Claims {
  sub?: string;
  app_metadata?: { role?: string; onboarded?: boolean };
}

async function readClaims(req: NextRequest, res: { current: NextResponse }): Promise<Claims | null> {
  const supabase = createServerClient(process.env.SUPABASE_URL ?? "", process.env.SUPABASE_ANON_KEY ?? "", {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res.current = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.current.cookies.set(name, value, options));
      },
    },
  });
  const auth = supabase.auth as unknown as {
    getClaims?: () => Promise<{ data: { claims: Claims } | null }>;
    getUser: () => Promise<{ data: { user: { id: string; app_metadata: Claims["app_metadata"] } | null } }>;
  };
  try {
    if (typeof auth.getClaims === "function") {
      const { data } = await auth.getClaims();
      return data?.claims ?? null;
    }
    const { data } = await auth.getUser();
    return data.user ? { sub: data.user.id, app_metadata: data.user.app_metadata } : null;
  } catch {
    return null;
  }
}

export async function middleware(req: NextRequest) {
  const res = { current: NextResponse.next({ request: req }) };
  const path = req.nextUrl.pathname;
  if (path.startsWith("/auth/confirm")) return res.current;

  const claims = await readClaims(req, res);
  const role = claims?.app_metadata?.role;
  const onboarded = claims?.app_metadata?.onboarded === true;
  const isPublic = PUBLIC.some((p) => path === p || path.startsWith(`${p}/`));

  const redirect = (to: string) => {
    const r = NextResponse.redirect(new URL(to, req.url));
    res.current.cookies.getAll().forEach((c) => r.cookies.set(c));
    return r;
  };

  if (!claims || !role || !HOME[role]) {
    if (isPublic) return res.current;
    const target = new URL("/login", req.url);
    if (path !== "/") target.searchParams.set("next", path);
    return redirect(target.pathname + target.search);
  }

  const home = role === "candidate" && !onboarded ? "/onboarding" : HOME[role];
  if (isPublic || path === "/") return redirect(home);
  if (role === "candidate" && !onboarded && path !== "/onboarding") return redirect("/onboarding");
  if (path === "/onboarding" && (role !== "candidate" || onboarded)) return redirect(HOME[role]);
  if (path.startsWith("/admin") && role !== "admin") return redirect(home);
  if (path.startsWith("/reviewer") && role !== "admin" && role !== "reviewer") return redirect(home);
  if (path.startsWith("/candidate") && role !== "candidate") return redirect(home);
  return res.current;
}

export const config = {
  runtime: "nodejs",
  matcher: ["/((?!api/|_next/static|_next/image|runtime-config.js|favicon.ico|robots.txt|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt|js|css|map)$).*)"],
};
