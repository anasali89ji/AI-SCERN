/**
 * A-01 — shared guard for internal/admin API endpoints.
 *
 * Before this guard existed, /api/pipeline, /api/pipeline-stats and
 * /api/pipeline/push answered unauthenticated requests: a public GET leaked
 * the 20 most recent pipeline jobs (scan UUIDs, verdicts, user feedback,
 * confidence scores) and a public POST could enqueue jobs or trigger the
 * HuggingFace dataset push.
 *
 * Accepts either:
 *   1. Service auth — `X-Internal-Secret` header matching INTERNAL_API_SECRET
 *      (constant-time comparison). Used by cron/CI callers with no session.
 *   2. Admin session — a signed-in Clerk user whose publicMetadata.role is
 *      ADMIN or OWNER (or who is listed in ALLOWED_ADMIN_IDS).
 *
 * Everything else gets 401. Keep this in sync with middleware.ts
 * (isAdminUser) if the role set ever changes.
 */
import { timingSafeEqual } from 'crypto'
import { auth } from '@clerk/nextjs/server'
import type { NextRequest, NextResponse } from 'next/server'

const ADMIN_ROLES = new Set(['ADMIN', 'OWNER'])

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) {
    // Compare against itself to keep the timing profile flat, then fail.
    timingSafeEqual(ba, ba)
    return false
  }
  return timingSafeEqual(ba, bb)
}

export interface AdminApiGuard {
  ok: boolean
  response?: NextResponse
}

export async function requireAdminApi(req: NextRequest): Promise<AdminApiGuard> {
  // 1) Service auth (constant-time)
  const supplied = req.headers.get('x-internal-secret')
  const expected = process.env.INTERNAL_API_SECRET
  if (supplied && expected && safeEqual(supplied, expected)) {
    return { ok: true }
  }

  // 2) Admin session
  try {
    const { userId, sessionClaims } = await auth()
    if (userId) {
      const allowedIds = (process.env.ALLOWED_ADMIN_IDS ?? '')
        .split(',').map(s => s.trim()).filter(Boolean)
      const metadata = (sessionClaims?.publicMetadata as Record<string, unknown>) ?? {}
      const role = (metadata?.role as string | undefined)?.toUpperCase() ?? ''
      if (allowedIds.includes(userId) || ADMIN_ROLES.has(role)) {
        return { ok: true }
      }
    }
  } catch {
    // Not signed in / Clerk unavailable — fall through to 401.
  }

  return {
    ok: false,
    response: Response.json(
      { success: false, error: 'Unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    ) as NextResponse,
  }
}
