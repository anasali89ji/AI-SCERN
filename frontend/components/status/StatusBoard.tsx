'use client'

/**
 * B-01 — the status page used to hardcode every service as "operational"
 * (including "Billing & Credits", whose billing routes are disabled), showed
 * "Last checked" as the server render time, and displayed invented uptime
 * figures (99.9% / 99.8%). This component reads the REAL /api/health
 * response (which since C-01 returns honest per-component states and 503
 * when degraded) and renders only what is actually measured.
 */

import { useCallback, useEffect, useState } from 'react'
import {
  Activity, Ban, CircleCheck, CircleDashed, Clock,
  RefreshCw, TriangleAlert,
} from 'lucide-react'

interface HealthBody {
  status: 'ok' | 'degraded'
  db: string
  signal_worker: string
  gpu_worker: string
  gemini: string
  nvidia_nim: string
  huggingface: string
  version: string | null
  commit: string | null
  timestamp: string
}

type ServiceStatus = 'operational' | 'degraded' | 'unconfigured' | 'disabled'

interface Service {
  name: string
  detail: string
  status: ServiceStatus
  note?: string
}

function componentToStatus(raw: string): ServiceStatus {
  if (raw === 'ok' || raw === 'configured') return 'operational'
  if (raw === 'unconfigured') return 'unconfigured'
  return 'degraded'
}

const STATUS_STYLES: Record<ServiceStatus, { dot: string; text: string; label: string }> = {
  operational:   { dot: 'bg-emerald-500',  text: 'text-emerald-400',     label: 'Operational' },
  degraded:      { dot: 'bg-amber-400',    text: 'text-amber-400',       label: 'Degraded' },
  unconfigured:  { dot: 'bg-silver-600',   text: 'text-silver-500',      label: 'Not configured' },
  disabled:      { dot: 'bg-silver-600',   text: 'text-silver-500',      label: 'Disabled' },
}

const GPU_NOTES: Record<string, string> = {
  'api-mismatch':
    'The deployed Space does not expose the endpoints the frontend calls. Needs a redeploy from hf-space-gpu-worker/ (see docs/IMG_WORKER_RECOVERY.md).',
  offline: 'The Space did not answer within the probe budget.',
}

function buildServices(h: HealthBody): Service[] {
  return [
    {
      name: 'Database (Supabase)',
      detail: 'Rate-limit RPC probe',
      status: h.db === 'ok' ? 'operational' : 'degraded',
      note: h.db !== 'ok' ? `Probe result: ${h.db}` : undefined,
    },
    {
      name: 'Computer-Vision Worker (signal-worker)',
      detail: 'Python CV pipeline',
      status: componentToStatus(h.signal_worker),
      note: h.signal_worker === 'offline' ? 'Worker configured but unreachable.' : undefined,
    },
    {
      name: 'GPU Image Worker (ZeroGPU Space)',
      detail: 'Diffusion layers L5/L5b',
      status: componentToStatus(h.gpu_worker),
      note: GPU_NOTES[h.gpu_worker],
    },
    {
      name: 'Web Application & API',
      detail: 'This page is served by the app you are checking',
      status: 'operational',
      note: 'If you can read this, the app is up and serving requests.',
    },
    {
      name: 'Vendor fallbacks (Gemini / NVIDIA / HF)',
      detail: 'API key presence check',
      status:
        h.gemini === 'configured' || h.nvidia_nim === 'configured' || h.huggingface === 'configured'
          ? 'operational'
          : 'unconfigured',
      note: `Gemini ${h.gemini} · NVIDIA NIM ${h.nvidia_nim} · HuggingFace ${h.huggingface} (key presence only — not live calls).`,
    },
    {
      name: 'Billing & Credits',
      detail: 'Billing is disabled — Aiscern is currently free',
      status: 'disabled',
      note: 'The billing routes return "Billing is disabled. Aiscern is free." This row will update if billing is ever enabled.',
    },
  ]
}

export default function StatusBoard() {
  const [health, setHealth] = useState<HealthBody | null>(null)
  const [failed, setFailed] = useState(false)
  const [lastChecked, setLastChecked] = useState<Date | null>(null)
  const [loading, setLoading] = useState(false)

  const check = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    try {
      // 503 responses still carry the full JSON body (C-01) — parse both.
      const res = await fetch('/api/health', { cache: 'no-store' })
      if (!res.ok && res.status !== 503) throw new Error(`HTTP ${res.status}`)
      const body = (await res.json()) as HealthBody
      setHealth(body)
      setLastChecked(new Date())
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { check() }, [check])

  const services: Service[] | null = health ? buildServices(health) : null
  const allOperational = !!services && services.every(s => s.status === 'operational' || s.status === 'disabled')
  const anyDegraded = !!services && services.some(s => s.status === 'degraded')

  return (
    <>
      {/* Hero */}
      <section className="pt-10 pb-12 md:py-20">
        <div className="max-w-3xl 2xl:max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 2xl:px-10 text-center">
          <div
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold mb-6 ${
              anyDegraded
                ? 'bg-amber-400/10 border border-amber-400/20 text-amber-400'
                : allOperational && !failed
                  ? 'bg-emerald-400/10 border border-emerald-400/20 text-emerald-400'
                  : 'bg-silver-600/10 border border-white/20 text-silver-400'
            }`}
          >
            {anyDegraded ? (
              <><TriangleAlert className="w-4 h-4" /> Service degradation detected</>
            ) : allOperational && !failed ? (
              <><CircleCheck className="w-4 h-4" /> All systems operational</>
            ) : (
              <><CircleDashed className="w-4 h-4" /> Checking live status…</>
            )}
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-white mb-4">System Status</h1>
          <p className="text-silver-700">
            Live operational status for Aiscern services, read from the{' '}
            <code className="text-xs bg-surface px-1.5 py-0.5 rounded">/api/health</code> probe.
            Last checked: {lastChecked ? lastChecked.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }) : '—'}
          </p>
          <button
            onClick={check}
            disabled={loading}
            className="mt-6 inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/[0.08] bg-surface-elevated text-sm font-medium text-silver-700 hover:border-accent hover:text-accent transition-all duration-200 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Re-check now
          </button>
        </div>
      </section>

      {/* Service Grid */}
      <section className="pb-16">
        <div className="max-w-3xl 2xl:max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 2xl:px-10">
          <h2 className="text-sm font-bold text-silver-600 uppercase tracking-widest mb-4">Services</h2>
          <div className="card border border-silver-300 rounded-xl divide-y divide-border/40">
            {(services ?? []).map((service, i) => {
              const style = STATUS_STYLES[service.status]
              return (
                <div key={i} className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-0 px-5 py-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="relative flex h-2.5 w-2.5 mt-1.5 shrink-0">
                      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${style.dot}`} />
                    </span>
                    <div className="min-w-0">
                      <span className="text-sm font-medium text-white block truncate">{service.name}</span>
                      <span className="text-xs text-silver-600 block">{service.detail}</span>
                      {service.note && (
                        <span className="text-xs text-silver-600 block mt-1 max-w-xl leading-relaxed">{service.note}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 pl-[22px] sm:pl-0 shrink-0">
                    <span className="text-xs text-silver-600 flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {service.status === 'operational' ? 'probed live' : 'probe-based'}
                    </span>
                    <span className={`text-xs font-semibold capitalize flex items-center gap-1 ${style.text}`}>
                      {service.status === 'disabled' && <Ban className="w-3 h-3" aria-hidden="true" />}
                      {style.label}
                    </span>
                  </div>
                </div>
              )
            })}
            {failed && (
              <div className="px-5 py-4 text-sm text-amber-400 flex items-center gap-2">
                <TriangleAlert className="w-4 h-4" aria-hidden="true" />
                The health probe itself failed — the API is not answering. Retry with “Re-check now”.
              </div>
            )}
          </div>

          {/* Deploy info — honest, sourced from the health payload (no invented uptime) */}
          {health && (
            <div className="mt-6 grid sm:grid-cols-3 gap-4">
              <div className="card border border-silver-300 rounded-xl p-4 text-center">
                <div className="text-2xl font-black text-white mb-1 truncate">{health.version ?? '—'}</div>
                <div className="text-xs text-silver-600">App version</div>
              </div>
              <div className="card border border-silver-300 rounded-xl p-4 text-center">
                <div className="text-2xl font-black text-white mb-1 truncate" title={health.commit ?? undefined}>
                  {health.commit ? health.commit.slice(0, 7) : 'unknown'}
                </div>
                <div className="text-xs text-silver-600">Deployed commit</div>
              </div>
              <div className="card border border-silver-300 rounded-xl p-4 text-center">
                <div className="text-2xl font-black text-white mb-1">
                  {health.status === 'ok' ? 'Healthy' : 'Degraded'}
                </div>
                <div className="text-xs text-silver-600">Overall (per /api/health)</div>
              </div>
            </div>
          )}

          {/* Incident History */}
          <div className="mt-10">
            <h2 className="text-sm font-bold text-silver-600 uppercase tracking-widest mb-4">Recent Incidents</h2>
            <div className="card border border-silver-300 rounded-xl p-6 text-center text-silver-600 text-sm flex items-center justify-center gap-2">
              <Activity className="w-4 h-4 text-silver-500" aria-hidden="true" />
              No incidents have been recorded yet. This section lists incidents when they are documented.
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
