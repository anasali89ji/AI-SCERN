import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// ── Route matchers ────────────────────────────────────────────────────────────
const isProtected = createRouteMatcher([
  '/dashboard(.*)', '/detect(.*)', '/batch(.*)', '/history(.*)',
  '/profile(.*)',   '/settings(.*)', '/chat(.*)',  '/scraper(.*)',
  '/pipeline(.*)',  '/forensic(.*)',
])

const isAdminRoute = createRouteMatcher([
  '/admin(.*)', '/api/admin(.*)',
])

// ── CORS — restrict to known trusted origins ──────────────────────────────────
const ALLOWED_ORIGINS = new Set([
  'https://aiscern.com',
  'https://www.aiscern.com',
  'https://clerk.aiscern.com',
  'https://accounts.aiscern.com',
  'https://admin.aiscern.com',
])

function applyCors(req: NextRequest, res: NextResponse): NextResponse {
  const origin = req.headers.get('origin') ?? ''

  // Same-origin requests have no Origin header — allow freely
  if (!origin) return res

  if (ALLOWED_ORIGINS.has(origin)) {
    res.headers.set('Access-Control-Allow-Origin',  origin)
    res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
    // D-01 — X-Internal-Secret is deliberately NOT listed: it authenticates
    // server-to-server callers, which are not subject to CORS. Allowing it
    // here taught browsers that any script on our own origins may attach the
    // internal secret to cross-origin requests.
    res.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    res.headers.set('Vary', 'Origin')
  } else {
    // Unknown origin — block CORS (do NOT send wildcard *)
    res.headers.delete('Access-Control-Allow-Origin')
  }

  return res
}

// ── Handle OPTIONS preflight ──────────────────────────────────────────────────
function handlePreflight(req: NextRequest): NextResponse | null {
  if (req.method !== 'OPTIONS') return null
  const origin = req.headers.get('origin') ?? ''
  if (!ALLOWED_ORIGINS.has(origin)) {
    return new NextResponse(null, { status: 403 })
  }
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin':  origin,
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      // D-01 — keep X-Internal-Secret out of browser-reachable preflights;
      // see applyCors above.
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age':       '86400',
      'Vary': 'Origin',
    },
  })
}

// ── Admin role helpers ────────────────────────────────────────────────────────
// C-09 — this WIDE set is deliberately kept: /admin is a multi-role staff
// dashboard (ANALYST/MARKETING/SUPPORT/... each have their own pages, gated
// per-page by RoleGuard). It is only the coarse outer gate for /admin(.*) and
// /api/admin(.*) paths. Sensitive /api/admin routes re-verify with a
// hierarchical minimum role inside verifyAdmin('<ROLE>') — see
// lib/auth/verify-admin.ts — so a low-privilege staff role cannot reach
// another section's data by calling its API directly.
const ADMIN_ROLES = new Set([
  'ADMIN', 'OWNER', 'EXECUTIVE', 'MANAGER',
  'ANALYST', 'MARKETING', 'SUPPORT',
])

const ALLOWED_ADMIN_IDS = (process.env.ALLOWED_ADMIN_IDS ?? '')
  .split(',').map(s => s.trim()).filter(Boolean)

function isAdminUser(userId: string, metadata: Record<string, unknown>): boolean {
  if (ALLOWED_ADMIN_IDS.includes(userId)) return true
  const role = (metadata?.role as string | undefined)?.toUpperCase() ?? ''
  return ADMIN_ROLES.has(role)
}

const MAINTENANCE_EXEMPT = [
  '/maintenance',
  '/api/maintenance',
  '/api/auth',
  '/login',
  '/signup',
  '/_next',
  '/favicon',
  '/api/webhook',
  // Without these, enabling maintenance mode locks the admin out of the
  // one panel that can turn it back off again -- the only way back in
  // would be being on an allowed IP or localhost. Admin auth is already
  // enforced separately below (isProtected), so exempting these from the
  // maintenance gate doesn't open anything up.
  '/admin',
  '/api/admin',
]

function isExempt(pathname: string): boolean {
  return MAINTENANCE_EXEMPT.some(p => pathname.startsWith(p))
}

// ── Maintenance state cache (PERF-M1) ────────────────────────────────────────
// checkMaintenanceMode() runs on EVERY non-exempt request (pages AND /api/*).
// Before this cache it created a fresh Supabase client and ran a DB query per
// request — 50–300ms of avoidable TTFB on every navigation and API call, and
// a likely contributor to "slow initial load / slow dashboard navigation"
// on a busy database. A 10s per-instance TTL keeps maintenance toggles
// propagating quickly (an admin flipping maintenance off waits at most ~10s
// for the site to return) while eliminating the per-request round-trip at
// any real traffic volume.
interface MaintenanceState {
  enabled: boolean
  message: string
  duration: string
  allowed_ips: string[]
}

let maintenanceCache: { at: number; state: MaintenanceState | null } | null = null
const MAINTENANCE_CACHE_TTL_MS = 10_000

// Module-level client reuse: createClient() per request re-created the whole
// Supabase client (fetch bindings, auth state machine) on every request.
let maintenanceDbClient: SupabaseClient | null = null
function getMaintenanceDb(url: string, key: string) {
  if (!maintenanceDbClient) {
    maintenanceDbClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  }
  return maintenanceDbClient
}

async function checkMaintenanceMode(req: Request): Promise<MaintenanceState | null> {
  const now = Date.now()
  if (maintenanceCache && now - maintenanceCache.at < MAINTENANCE_CACHE_TTL_MS) {
    return maintenanceCache.state
  }

  let state: MaintenanceState | null = null
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) {
      console.error('[MAINTENANCE] Missing Supabase credentials')
    } else {
      const db = getMaintenanceDb(url, key)

      const { data, error } = await db
        .from('site_settings')
        .select('key, value')
        .in('key', ['maintenance_enabled', 'maintenance_message', 'maintenance_duration', 'maintenance_allowed_ips'])

      if (error) {
        console.error('[MAINTENANCE] DB error:', error.message)
      } else if (data) {
        const settings: Record<string, string> = {}
        for (const row of data) {
          settings[row.key] = row.value
        }

        const allowed_ips: string[] = []
        try {
          allowed_ips.push(...JSON.parse(settings.maintenance_allowed_ips || '[]'))
        } catch { /* ignore */ }

        state = {
          enabled: settings.maintenance_enabled === 'true',
          message: settings.maintenance_message || 'We are currently performing scheduled maintenance. Please check back soon.',
          duration: settings.maintenance_duration || '',
          allowed_ips,
        }
      }
    }
  } catch (err) {
    console.error('[MAINTENANCE] Unexpected error:', err)
  }

  // Cache errors for the same TTL: an unreachable DB should not turn into a
  // per-request retry storm. state === null is treated as "not enabled"
  // (same behavior as before the cache).
  maintenanceCache = { at: now, state }
  return state
}

export default clerkMiddleware(async (auth, req: NextRequest) => {
  const { pathname } = req.nextUrl

  // OPTIONS preflight — handle before auth
  const preflight = handlePreflight(req)
  if (preflight) return applyCors(req, preflight)

  // ── Maintenance Mode Check ────────────────────────────────────────────────
  if (!isExempt(pathname)) {
    const maintenance = await checkMaintenanceMode(req)
    
    if (maintenance?.enabled) {
      const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0].trim()
        || req.headers.get('x-real-ip')
        || 'unknown'

      // FIXED: Only allow IPs explicitly in the list + localhost
      // Empty list = NO ONE gets through (except localhost)
      const isAllowed = maintenance.allowed_ips.includes(clientIp)
        || clientIp === '127.0.0.1'
        || clientIp === '::1'

      console.log(`[MAINTENANCE] IP: ${clientIp}, Allowed: ${isAllowed}, List: ${JSON.stringify(maintenance.allowed_ips)}`)

      if (!isAllowed) {
        const url = new URL('/maintenance', req.url)
        if (maintenance.message) url.searchParams.set('msg', encodeURIComponent(maintenance.message))
        if (maintenance.duration) url.searchParams.set('dur', encodeURIComponent(maintenance.duration))
        const res = NextResponse.redirect(url)
        // Without this, the redirect response itself (and the RSC payload
        // Next.js fetches for client-side <Link> navigation) was cacheable
        // by the client Router Cache. A hard reload always hit middleware
        // and correctly bounced to /maintenance, but a prefetched or
        // already-visited dashboard route could still be served straight
        // from the client cache on soft navigation, skipping middleware
        // entirely — "site still reloads [to maintenance] and shows
        // separate maintenance page" but other pages stayed reachable.
        // Forcing no-store on every gated response stops that route from
        // ever being cached client-side while maintenance mode is on.
        res.headers.set('Cache-Control', 'no-store, must-revalidate')
        return res
      }
    }
  }

  // Admin route guard — requires auth + admin role (server-side, not client-side)
  if (isAdminRoute(req)) {
    const { userId, sessionClaims } = await auth()
    if (!userId) {
      const url = new URL('/login', req.url)
      url.searchParams.set('redirect_url', req.nextUrl.pathname)
      return NextResponse.redirect(url)
    }
    const metadata = (sessionClaims?.publicMetadata as Record<string, unknown>) ?? {}
    if (!isAdminUser(userId, metadata)) {
      return NextResponse.redirect(new URL('/unauthorized', req.url))
    }
    return applyCors(req, NextResponse.next())
  }

  // ── Auth guard ────────────────────────────────────────────────────────────
  if (isProtected(req)) {
    const { userId } = await auth()
    if (!userId) {
      const url = new URL('/login', req.url)
      url.searchParams.set('redirect_url', req.nextUrl.pathname)
      return NextResponse.redirect(url)
    }
  }

  return applyCors(req, NextResponse.next())
})

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff|woff2|ttf|map)).*)',
  ],
}
