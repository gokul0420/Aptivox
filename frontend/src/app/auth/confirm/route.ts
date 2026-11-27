import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Confirms the email from the verification link, then signs out so the user logs in with an OTP. */
export async function GET(req: NextRequest) {
  const tokenHash = req.nextUrl.searchParams.get("token_hash");
  const type = (req.nextUrl.searchParams.get("type") ?? "invite") as EmailOtpType;
  const configured = process.env.APP_URL;
  const origin = configured && !(process.env.VERCEL && configured.includes("localhost")) ? configured : req.nextUrl.origin;
  if (!tokenHash) return NextResponse.redirect(new URL("/login?verify_error=missing", origin));

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL(error ? "/login?verify_error=expired" : "/login?verified=1", origin));
}
