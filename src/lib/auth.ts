import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Team } from "@/db/schema";

const COOKIE = "hs_session";

function secret() {
  const s = process.env.AUTH_SECRET || "homesphere-demo-fallback-secret-please-set-AUTH_SECRET";
  return new TextEncoder().encode(s);
}

export type Session = { userId: number; name: string; email: string; team: Team; repId: number | null };

export async function createSession(s: Session) {
  const token = await new SignJWT({ ...s })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("14d")
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
}

export async function verifyToken(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload as unknown as Session;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  return verifyToken((await cookies()).get(COOKIE)?.value);
}

export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

/** Server-side permission check: own team (or manager) may act. */
export function canAct(s: Session, team: string) {
  return s.team === "manager" || s.team === team || team === "all";
}

export async function requireTeam(team: string) {
  const s = await requireSession();
  if (!canAct(s, team)) throw new Error(`Only the ${team} team can do this (you are in ${s.team}).`);
  return s;
}

export const SESSION_COOKIE = COOKIE;
