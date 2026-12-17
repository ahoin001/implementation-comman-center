/** Signed-in user id, set by the auth gate before data loads. */
let actorId: string | null = null
let actorEmail: string | null = null

export function setActorId(id: string | null, email?: string | null) {
  actorId = id
  if (email !== undefined || id === null) actorEmail = email?.trim().toLowerCase() || null
}

export function getActorId(): string {
  if (!actorId) throw new Error('Not signed in')
  return actorId
}

/** Signed-in user's email, lowercased. Null when signed out or running without Supabase. */
export function getActorEmail(): string | null {
  return actorEmail
}
