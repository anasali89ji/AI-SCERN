/**
 * C-01 regression tests — /api/health semantics.
 *
 * The endpoint must:
 *   1. Return HTTP 503 (status: degraded) when a configured component is
 *      unhealthy (db not ok, signal_worker offline, gpu_worker api-mismatch
 *      or offline) instead of the old always-200 `status: ok`.
 *   2. Treat 'unconfigured' optional workers as NOT degraded.
 *   3. Omit `uptime` (was always 0 on the edge runtime).
 *   4. Include a `commit` field (null when VERCEL_GIT_COMMIT_SHA is unset).
 *   5. Hide internal diagnostics (platform, region, gpu_worker_detail)
 *      from the public response; show them only with X-Internal-Secret.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const ENV = { ...process.env }

function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new Request('http://localhost/api/health', { headers }) as unknown as NextRequest
}

/** Stub global fetch: ok-JSON for everything by default. */
function stubFetch(impl?: (url: string, init?: RequestInit) => Promise<Response>) {
  const fallback = async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  return vi.stubGlobal('fetch', impl ? (async (input: any, init?: RequestInit) => impl(String(input), init)) : fallback)
}

/** C-01 — env the DB probe needs to actually run (vs. short-circuit degraded). */
function setDbEnv() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.example.com'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc-role-key'
}

async function getRoute() {
  const mod = await import('@/app/api/health/route')
  return mod.GET
}

describe('GET /api/health (C-01)', () => {
  beforeEach(() => {
    delete process.env.PYTHON_WORKER_URL
    delete process.env.HF_GPU_WORKER_URL
    delete process.env.VERCEL_GIT_COMMIT_SHA
    delete process.env.INTERNAL_API_SECRET
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    delete process.env.GEMINI_API_KEY
    delete process.env.NVIDIA_API_KEY
    delete process.env.HUGGINGFACE_API_TOKEN
  })

  afterEach(() => {
    process.env = { ...ENV }
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('returns 200 ok when the DB probe succeeds and workers are unconfigured', async () => {
    setDbEnv()
    stubFetch()
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('ok')
    expect(body.db).toBe('ok')
    expect(body.signal_worker).toBe('unconfigured')
    expect(body.gpu_worker).toBe('unconfigured')
  })

  it('returns 503 degraded when the DB probe fails', async () => {
    setDbEnv()
    stubFetch(async () => new Response('boom', { status: 500 }))
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.status).toBe('degraded')
    expect(body.db).toBe('degraded')
  })

  it('returns 503 degraded when the DB probe times out / throws', async () => {
    setDbEnv()
    stubFetch(async () => { throw new Error('network down') })
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(503)
    expect((await res.json()).db).toBe('timeout')
  })

  it('reports degraded when required Supabase env is missing (no silent ok)', async () => {
    // NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY both deleted in
    // beforeEach — the probe must short-circuit to degraded, never ok.
    stubFetch()
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.status).toBe('degraded')
    expect(body.db).toBe('degraded')
  })

  it('probes the DB read-only: HEAD against a table, never the write RPC', async () => {
    // C-01 regression: the old probe POSTed check_and_increment_rate_limit
    // with the anon key — a write on every poll that also failed in
    // production (anon has no EXECUTE on that internal RPC).
    setDbEnv()
    const calls: { url: string; init?: RequestInit }[] = []
    stubFetch(async (url, init) => {
      calls.push({ url, init })
      return new Response(null, { status: 200 })
    })
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    const dbCall = calls.find(c => c.url.includes('/rest/v1/'))
    expect(dbCall).toBeDefined()
    expect(dbCall!.url).not.toContain('/rpc/')
    expect(dbCall!.url).toContain('rate_limits')
    expect(dbCall!.init?.method).toBe('HEAD')
    expect(dbCall!.init?.body).toBeUndefined()
    // authenticates with the service key, not the anon key
    const headers = dbCall!.init?.headers as Record<string, string>
    expect(headers.apikey).toBe('svc-role-key')
    expect(headers.Authorization).toBe('Bearer svc-role-key')
  })

  it('returns 503 when the signal worker is configured but offline', async () => {
    process.env.PYTHON_WORKER_URL = 'https://worker.example.com'
    stubFetch(async () => { throw new Error('unreachable') })
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.signal_worker).toBe('offline')
  })

  it('returns 503 when the GPU Space runs mismatched API names (B-02)', async () => {
    process.env.HF_GPU_WORKER_URL = 'https://demo.example.com'
    stubFetch(async (url) => {
      if (url.endsWith('/config')) {
        return new Response(JSON.stringify({ dependencies: [{ api_name: 'run_gpu_analysis' }, { api_name: 'analyze' }] }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.gpu_worker).toBe('api-mismatch')
  })

  it('stays 200 when the GPU Space exposes both expected api names', async () => {
    setDbEnv()
    process.env.HF_GPU_WORKER_URL = 'https://demo.example.com'
    stubFetch(async (url) => {
      if (url.endsWith('/config')) {
        return new Response(JSON.stringify({ dependencies: [{ api_name: 'diffusion_inversion' }, { api_name: 'diffusion_snapback' }] }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })
    const GET = await getRoute()
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    expect((await res.json()).gpu_worker).toBe('ok')
  })

  it('never reports uptime and always includes commit (null when unknown)', async () => {
    stubFetch()
    const GET = await getRoute()
    const body = await (await GET(makeRequest())).json()
    expect(body).not.toHaveProperty('uptime')
    expect(body.commit).toBeNull()
  })

  it('includes the SHA when VERCEL_GIT_COMMIT_SHA is set', async () => {
    process.env.VERCEL_GIT_COMMIT_SHA = 'abc1234'
    stubFetch()
    const GET = await getRoute()
    const body = await (await GET(makeRequest())).json()
    expect(body.commit).toBe('abc1234')
  })

  it('hides internal diagnostics from the public response', async () => {
    stubFetch()
    const GET = await getRoute()
    const body = await (await GET(makeRequest())).json()
    expect(body).not.toHaveProperty('internal')
    expect(body).not.toHaveProperty('platform')
    expect(body).not.toHaveProperty('region')
    expect(body).not.toHaveProperty('gpu_worker_detail')
  })

  it('reveals internal diagnostics only with the correct X-Internal-Secret', async () => {
    process.env.INTERNAL_API_SECRET = 'letmein'
    stubFetch()
    const GET = await getRoute()
    const wrong = await (await GET(makeRequest({ 'x-internal-secret': 'wrong' }))).json()
    expect(wrong).not.toHaveProperty('internal')

    const right = await (await GET(makeRequest({ 'x-internal-secret': 'letmein' }))).json()
    expect(right.internal).toBeDefined()
    expect(right.internal).toHaveProperty('platform')
    expect(right.internal).toHaveProperty('region')
  })
})
