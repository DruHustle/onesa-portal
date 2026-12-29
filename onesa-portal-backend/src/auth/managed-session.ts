import { createHmac } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { audit, db, outsideTransaction } from "../services/db.js";
import { HttpError } from "../services/workflows.js";
import type { Role } from "../access/roles.js";

/** The working day of one authenticator code, in seconds. */
export const managedSessionLifetime = 28800;
/** How long the Portal works on without asking Identity again, in seconds. */
export const managedSessionLease = 300;
/** Ask early, so that somebody at work never waits for the answer. */
const askBefore = 120;
/** The API's and the database's clocks may differ a little. */
const clockDifference = 60;

const answer = z.discriminatedUnion("active", [
  z.object({
    active: z.literal(true),
    user_id: z.uuid(),
    product: z.literal("portal"),
    roles: z.array(z.string().max(64)).min(1).max(16),
    mfa_time: z.number().int().positive(),
  }),
  z.object({ active: z.literal(false) }),
]);
export type StandingSignIn = Extract<z.infer<typeof answer>, { active: true }>;
/** Identity is busy or has a fault, or something else answered: an earlier version, or the network in front of it. */
class NoAnswer extends Error {
  override name = "NoAnswer";
  constructor(readonly status: number) {
    super("No answer from Onesa Identity");
  }
}
/** Why there was no answer, for the log. */
export const unanswered = (error: unknown) => ({
  reason: error instanceof Error ? error.name : "Error",
  ...(error instanceof NoAnswer ? { status: error.status } : {}),
});
/** Identity's word on one Portal sign-in. `null`: it no longer stands. An error: no answer. */
export interface SignInStanding {
  name(session: string, accessToken: string): Promise<StandingSignIn | null>;
  ask(session: string): Promise<StandingSignIn | null>;
}

// The account service belongs to the issuer, and both addresses are public.
// Another issuer names its own; an empty value keeps sessions at five minutes.
const accountServices = new Map([
  ["https://auth.onesa.eu/", "https://account.onesa.eu"],
]);
export function accountServiceOrigin(issuer: string): string | undefined {
  const configured = process.env.ONESA_IDENTITY_ACCOUNT_ORIGIN;
  if (configured === undefined) return accountServices.get(issuer);
  if (configured === "") return undefined;
  const url = new URL(z.url().parse(configured));
  if (url.protocol !== "https:" || configured !== url.origin)
    throw Error("The Onesa account service requires an absolute HTTPS origin");
  return configured;
}

export function signInStanding(
  config: { accountOrigin?: string; audience: string },
  transport: (
    url: string,
    options: RequestInit & { method: string },
  ) => Promise<Response> = fetch,
): SignInStanding | undefined {
  const { accountOrigin, audience } = config;
  if (!accountOrigin) return undefined;
  async function post(session: string, accessToken?: string) {
    const response = await transport(accountOrigin + "/internal/staff-session", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(4000),
      headers: {
        "content-type": "application/json",
        ...(accessToken ? { authorization: "Bearer " + accessToken } : {}),
      },
      body: JSON.stringify({ audience, session }),
    });
    // Identity refuses with 200 too, so nothing else can end a session.
    if (response.status !== 200) throw new NoAnswer(response.status);
    const result = answer.parse(await response.json());
    return result.active ? result : null;
  }
  return {
    name: (session, accessToken) => post(session, accessToken),
    ask: (session) => post(session),
  };
}

// Identity knows this sign-in by a name that only this server can compute. The
// session cookie may be renewed; the sign-in's person and time stay the same.
const signInName = (userId: string, signedInAt: string) =>
  "portal:" +
  createHmac("sha256", env.SESSION_KEY)
    .update(`onesa:portal-sign-in:v1:${userId}:${signedInAt}`)
    .digest("base64url");
// Whole milliseconds: a renewed cookie's session keeps no finer time.
const signedInAt = "floor(extract(epoch FROM created_at)*1000)::bigint::text";

/** Lets a session that has just begun last for the working day of its code, if Identity vouches for it. Returns whether it does. */
export async function keepForWorkingDay(
  standing: SignInStanding,
  sessionHash: string,
  accessToken: string,
  mfaTime: number,
): Promise<boolean> {
  const session = (
    await db.query<{ user_id: string; managed_role: string; at: string }>(
      `SELECT user_id,managed_role,${signedInAt} AS at FROM sessions WHERE token_hash=$1 AND managed_expires_at>now()`,
      [sessionHash],
    )
  ).rows[0];
  if (!session) return false;
  const signIn = await standing.name(
    signInName(session.user_id, session.at),
    accessToken,
  );
  if (
    signIn?.user_id !== session.user_id ||
    signIn.mfa_time !== mfaTime ||
    !signIn.roles.includes(session.managed_role)
  )
    return false;
  // Only the last possible moment moves. The session still needs Identity's word
  // again when its first five minutes are over.
  const kept = await db.query(
    `UPDATE sessions SET managed_expires_at=greatest(managed_expires_at,to_timestamp($2)) WHERE token_hash=$1 AND managed_expires_at>now()`,
    [sessionHash, mfaTime + managedSessionLifetime],
  );
  return kept.rowCount === 1;
}

export type ManagedSession = {
  userId: string;
  role: Role;
  /** Seconds until Identity must have confirmed the sign-in again; negative when overdue. */
  remaining: number;
  /** Seconds until the working day of the code is over. */
  lasting: number;
};

/** Confirms sessions with Identity. Requests of one session share one question. */
export function managedSessions(standing: SignInStanding | undefined) {
  const asked = new Map<string, Promise<boolean>>();
  async function ask(
    provider: SignInStanding,
    sessionHash: string,
    { userId, role }: ManagedSession,
  ) {
    const session = (
      await db.query<{ at: string }>(
        `SELECT ${signedInAt} AS at FROM sessions WHERE token_hash=$1 AND user_id=$2 AND managed_expires_at>now()`,
        [sessionHash, userId],
      )
    ).rows[0];
    if (!session) return false;
    const signIn = await provider.ask(signInName(userId, session.at));
    if (signIn?.user_id === userId && signIn.roles.includes(role)) {
      const kept = await db.query(
        `UPDATE sessions SET expires_at=least(now()+$2*interval '1 second',managed_expires_at)
          WHERE token_hash=$1 AND managed_expires_at>now()`,
        [sessionHash, managedSessionLease],
      );
      return kept.rowCount === 1;
    }
    const ended = await db.query("DELETE FROM sessions WHERE token_hash=$1", [
      sessionHash,
    ]);
    if (ended.rowCount) await audit(userId, "auth.managed_session_ended");
    return false;
  }
  /** Returns whether the session may be used for this request. */
  return async function confirm(
    sessionHash: string,
    session: ManagedSession,
    log: FastifyBaseLogger,
  ): Promise<boolean> {
    // Only an earlier version, back in use for a while, gives more than five
    // minutes at once. Identity has not confirmed those, so ask first.
    const live =
      session.remaining > 0 &&
      session.remaining <= managedSessionLease + clockDifference;
    // Without Identity's word a session ends with its first five minutes.
    if (!standing || (live && session.lasting <= session.remaining))
      return live;
    if (live && session.remaining > askBefore) return true;
    let question = asked.get(sessionHash);
    if (!question) {
      // The answer can arrive after the request that asked has ended.
      question = outsideTransaction(() =>
        ask(standing, sessionHash, session),
      ).finally(() => asked.delete(sessionHash));
      asked.set(sessionHash, question);
    }
    const notConfirmed = (error: unknown) =>
      log.warn(
        unanswered(error),
        "Onesa Identity did not confirm a Portal session",
      );
    if (live) {
      void question.catch(notConfirmed);
      return true;
    }
    try {
      return await question;
    } catch (error) {
      notConfirmed(error);
      // Not signed out: the same session goes on once Identity answers.
      throw new HttpError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Your sign-in could not be confirmed just now. Try again in a moment.",
      );
    }
  };
}
