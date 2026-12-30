// Supabase Auth's sign-up errors, read by their code (its docs: check error.code, not the HTTP status or the message). HTTP 422
// covers several states, and every 422 used to read "That username is taken" (Architect M3, 2026-12-30).
export type SignUpErrorKey = 'login.taken' | 'login.weakPassword' | 'login.signupClosed'

export function signUpErrorKey(err: { code?: string; message?: string } | null | undefined): SignUpErrorKey | null {
  const code = err?.code ?? ''
  if (code === 'user_already_exists' || code === 'email_exists') return 'login.taken'
  if (code === 'weak_password') return 'login.weakPassword'
  if (code === 'signup_disabled' || code === 'email_provider_disabled') return 'login.signupClosed'
  // an older server with no code: only its own words say "already registered"
  if (!code && /already (registered|exists)/i.test(err?.message ?? '')) return 'login.taken'
  return null
}

/** An error the sign-in page shows in the person's language (key) rather than the server's English (message). */
export class AuthMessageError extends Error {
  key: SignUpErrorKey
  constructor(key: SignUpErrorKey, message: string) { super(message); this.key = key }
}
