import { NextRequest, NextResponse } from 'next/server'

// Edge runtime: always dynamic by nature — no `force-dynamic` needed
export const runtime = 'edge'

const VERSION = '2.3.0'

/**
 * C-01 — constant-time string comparison for the edge runtime, where
 * node:crypto's timingSafeEqual is unavailable (only Web Crypto exists
 * there). XOR-accumulates over the UTF-8 bytes of both inputs; the length
 * mismatch is folded into the same accumulator so response timing does not
 * leak where (or whether) the two secrets diverge.
 */
function timingSafeEqualStr(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a)
  const bBytes = new TextEncoder().encode(b)
  const len = Math.max(aBytes.length, bBytes.length)
  let diff = aBytes.length ^ bBytes.length
  for (let i = 0; i < len; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0)
  }
  return diff === 0
}

/** C-01 — the detailed/protected health view is internal-only. */
function isInternalRequest(req: NextRequest): boolean {
  const supplied = req.headers.get('x-internal-secret')
  const expected = process.env.INTERNAL_API_SECRET
  return !!(supplied && expected && timingSafeEqualStr(supplied, expected))
}

export async function GET(req: NextRequest) {
  const platform = process.env.DEPLOYMENT_PLATFORM || 'unknown'
  const region   = process.env.VERCEL_REGION || process.env.CF_PAGES_BRANCH || 'unknown'

  // C-01 — read-only DB probe. The previous probe POSTed the
  // check_and_increment_rate_limit RPC with the anon key, which (a) WROTE a
  // rate_limits row on every poll and (b) failed permanently in production
  // because the anon key has no EXECUTE grant on that internal RPC —
  // reporting db:'degraded' (HTTP 503) while the database itself was healthy,
  // since every real data path uses the service role. The probe now issues a
  // read-only HEAD against a real table via PostgREST using the service key
  // (available in the edge runtime — middleware.ts runs the maintenance
  // check with the same key). A 200 means: PostgREST up AND the database
  // answering queries. No writes, no RPC privileges needed. Missing required
  // env (see lib/env-validator.ts) is reported as degraded, not silently ok.
  let dbStatus = 'unknown'
  const dbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const dbKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!dbUrl || !dbKey) {
    dbStatus = 'degraded'
  } else {
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 2000)

      const res = await fetch(
        `${dbUrl}/rest/v1/rate_limits?select=ip&limit=1`,
        {
          method: 'HEAD',
          headers: {
            'apikey': dbKey,
            'Authorization': `Bearer ${dbKey}`,
          },
          signal: controller.signal,
        }
      )
      clearTimeout(timeout)
      dbStatus = res.ok ? 'ok' : 'degraded'
    } catch {
      dbStatus = 'timeout'
    }
  }

  // C.2.1 — signal-worker (Python CV) health check (carries 25% image-detection weight)
  let workerStatus: 'ok' | 'offline' | 'unconfigured' = 'unconfigured'
  const workerUrl = process.env.PYTHON_WORKER_URL
  if (workerUrl) {
    try {
      const wCtl = new AbortController()
      const wTmo = setTimeout(() => wCtl.abort(), 3000)
      const wRes = await fetch(`${workerUrl}/health`, { signal: wCtl.signal })
      clearTimeout(wTmo)
      workerStatus = wRes.ok ? 'ok' : 'offline'
    } catch {
      workerStatus = 'offline'
    }
  }

  // IMG-WORKER-1 — HF ZeroGPU Space (L5/L5b) probe. Reads the Space's Gradio
  // /config (CPU-only, burns no GPU quota) and verifies the api_names the
  // frontend's callGpuWorker() depends on actually exist. A Space running
  // different code than hf-space-gpu-worker/ is reported as 'api-mismatch'
  // with the observed function list — that state makes every L5/L5b call fail
  // with 404 and previously surfaced only as a bare "GPU worker unavailable".
  let gpuWorkerStatus: 'ok' | 'api-mismatch' | 'offline' | 'unconfigured' = 'unconfigured'
  let gpuWorkerDetail: string | null = null
  const gpuUrl = process.env.HF_GPU_WORKER_URL
  if (gpuUrl) {
    try {
      const gCtl = new AbortController()
      const gTmo = setTimeout(() => gCtl.abort(), 5000)
      const gRes = await fetch(`${gpuUrl}/config`, { signal: gCtl.signal })
      clearTimeout(gTmo)
      if (gRes.ok) {
        const cfg   = await gRes.json() as { dependencies?: { api_name?: string | false }[] }
        const names = [...new Set((cfg.dependencies ?? [])
          .map(d => d.api_name)
          .filter((n): n is string => typeof n === 'string'))]
        const hasL5  = names.includes('diffusion_inversion')
        const hasL5b = names.includes('diffusion_snapback')
        if (hasL5 && hasL5b) {
          gpuWorkerStatus = 'ok'
        } else {
          gpuWorkerStatus = 'api-mismatch'
          gpuWorkerDetail = `Space exposes [${names.join(', ')}] but the frontend calls diffusion_inversion + diffusion_snapback — redeploy the Space from hf-space-gpu-worker/ (see docs/IMG_WORKER_RECOVERY.md)`
        }
      } else {
        gpuWorkerStatus = 'offline'
        gpuWorkerDetail = `GET /config returned HTTP ${gRes.status}`
      }
    } catch (err) {
      gpuWorkerStatus = 'offline'
      gpuWorkerDetail = err instanceof Error ? err.message : 'fetch failed'
    }
  }

  // MODULE 5 — Failure Visibility. Extends the per-worker status pattern
  // established above (C.2.1) to the paid-vendor fallback sources, so a
  // single endpoint gives full-system degraded-mode visibility for ops
  // rather than only covering the self-hosted worker.
  //
  // These are configuration/key-presence checks, not live round-trip calls —
  // a live "burn a real request" health check against paid vendors is
  // deliberately avoided here (cost + would itself consume rate limit /
  // quota on every health poll). Presence of a key is what these track;
  // actual per-request failures are surfaced via degraded_signals on the
  // detection responses themselves (see hf-analyze.ts DetectionResult).
  const geminiStatus: 'configured' | 'unconfigured' =
    (process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY_2) ? 'configured' : 'unconfigured'

  const nvidiaNimStatus: 'configured' | 'unconfigured' =
    (process.env.NVIDIA_API_KEY || process.env.NVIDIA_NIM_API_KEY) ? 'configured' : 'unconfigured'

  const hfStatus: 'configured' | 'unconfigured' =
    (process.env.HUGGINGFACE_API_TOKEN || process.env.HF_TOKEN) ? 'configured' : 'unconfigured'

  // C-01 — an actually-degraded component now fails the endpoint with 503
  // instead of the previous always-200 `status: ok`. 'unconfigured' is not a
  // runtime failure (the optional workers simply have no URL set), so it
  // does not fail the endpoint; 'offline' / 'api-mismatch' / db problems do.
  const degraded =
    dbStatus !== 'ok' ||
    workerStatus === 'offline' ||
    gpuWorkerStatus === 'api-mismatch' ||
    gpuWorkerStatus === 'offline'
  const status: 'ok' | 'degraded' = degraded ? 'degraded' : 'ok'

  // B-03 — commit SHA so a deployed instance can be tied to a repo revision.
  // Requires the VERCEL_GIT_COMMIT_SHA system env var to be exposed
  // (Vercel Dashboard → Settings → Environment Variables → System).
  const commit = process.env.VERCEL_GIT_COMMIT_SHA || null

  // C-01 — public payload is intentionally minimal. Internal diagnostics
  // (platform, region, vendor key presence, mismatch detail strings) are
  // only included for callers presenting the internal service secret.
  const body: Record<string, unknown> = {
    status,
    db: dbStatus,
    signal_worker: workerStatus,
    // IMG-WORKER-1 — ZeroGPU Space status alongside signal_worker above
    gpu_worker: gpuWorkerStatus,
    // MODULE 5 — per-vendor fallback visibility (key presence only)
    gemini: geminiStatus,
    nvidia_nim: nvidiaNimStatus,
    huggingface: hfStatus,
    version: VERSION,
    commit,
    timestamp: new Date().toISOString(),
  }

  if (isInternalRequest(req)) {
    body.internal = {
      platform,
      region,
      gpu_worker_detail: gpuWorkerDetail,
    }
  }

  return NextResponse.json(body, {
    status: degraded ? 503 : 200,
    headers: {
      'Cache-Control': 'no-store',
    }
  })
}
