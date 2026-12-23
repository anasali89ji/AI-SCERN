/**
 * Aiscern — Server-side admin role verification
 *
 * Admin routes MUST call verifyAdmin() before any data access.
 * Role is stored in Clerk publicMetadata: { role: "ADMIN" | "OWNER" | ... }
 *
 * Env: ADMIN_USER_IDS  — comma-separated Clerk user IDs always treated as admin
 *      (emergency fallback if metadata not yet set)
 *
 * SEC-02 FIX: Rate limiting (10/min per userId) added inside verifyAdmin so all
 * admin routes are protected without touching each route individually.
 *
 * C-09 FIX — hierarchical roles, enforced server-side. Previously every
 * /api/admin route accepted ALL seven staff roles, so e.g. a MARKETING user
 * could read the financial analytics API directly even though the finance
 * page is EXECUTIVE-gated: the client-side RoleGuard hierarchy
 * (components/dashboard/RoleGuard.tsx) was never enforced on the API side.
 * verifyAdmin() now takes an optional minimum role — each route states the
 * same minimum its consuming page requires (see the route files). The
 * default with no argument is SUPPORT, the lowest staff level, which is
 * exactly the old wide-set behaviour for routes every staff member uses.
 */
import { auth } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/ratelimit'

// C-09 — server-side mirror of the client RoleGuard hierarchy. ADMIN was
// missing from the client map entirely (an ADMIN-role user failed every
// RoleGuard page); it is fixed there and pinned here at the same level as
// OWNER. Unknown roles score -1 so they never pass by accident.
const ROLE_LEVEL: Record<string, number> = {
  USER: 0, SUPPORT: 1, MARKETING: 2, ANALYST: 3, MANAGER: 4, EXECUTIVE: 5, OWNER: 6, ADMIN: 6,
}

export interface AdminVerifyResult {
  userId: string
  role: string
}

/**
 * C-09 — verify the caller is staff at or above `minimum` (default SUPPORT).
 * ADMIN/OWNER (and env-listed ADMIN_USER_IDS) always pass every level.
 */
export async function verifyAdmin(minimum?: string): Promise<AdminVerifyResult | NextResponse> {
  try {
    const { userId, sessionClaims } = await auth()

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // SEC-02: Rate limit admin routes at 10 requests/min per userId to prevent
    // credential-stuffing attacks from hammering /api/admin/* endpoints
    const adminRl = await checkRateLimit('admin', userId)
    if (adminRl.limited) {
      return NextResponse.json(
        { error: 'Too many admin requests — slow down' },
        { status: 429, headers: { 'X-RateLimit-Reset': String(adminRl.reset) } }
      )
    }

    // Check Clerk publicMetadata role
    const meta = (sessionClaims as any)?.publicMetadata ?? {}
    const role = (meta.role as string | undefined)?.toUpperCase() ?? ''

    // Fallback: env-listed admin user IDs (full access at any level)
    const allowedIds = (process.env.ADMIN_USER_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean)
    if (allowedIds.includes(userId)) {
      return { userId, role: role || 'ADMIN' }
    }

    // C-09 — hierarchical check: caller must be at or above the route's
    // minimum staff level. Unknown roles score -1 and fail.
    const callerLevel  = ROLE_LEVEL[role] ?? -1
    const requiredLevel = ROLE_LEVEL[(minimum ?? 'SUPPORT').toUpperCase()] ?? 1
    if (callerLevel < requiredLevel) {
      return NextResponse.json({ error: 'Forbidden — insufficient role' }, { status: 403 })
    }

    return { userId, role: role || 'ADMIN' }
  } catch (err) {
    return NextResponse.json({ error: 'Auth error' }, { status: 401 })
  }
}

/** Convenience: returns true if result is an error response */
export function isAdminError(r: AdminVerifyResult | NextResponse): r is NextResponse {
  return r instanceof NextResponse
}
