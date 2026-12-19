'use client'

/**
 * B-08 — route-segment error boundary.
 *
 * Before this file existed, any unhandled exception during a server render
 * produced Next.js' default "Internal Server Error" page with no recovery
 * path. This boundary catches those errors, keeps the root layout (nav,
 * footer) intact, and offers a retry plus an error reference for support.
 */

import { useEffect } from 'react'
import Link from 'next/link'
import { Home, RotateCcw, TriangleAlert } from 'lucide-react'

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    // Surface to browser console / observability tooling.
    console.error('[aiscern:route-error]', error)
  }, [error])

  return (
    <main id="main-content" className="min-h-[60vh] bg-surface-deep pt-24 pb-16 flex items-center justify-center px-4">
      <div className="max-w-md w-full card border border-silver-300 rounded-xl p-8 text-center">
        <div className="w-12 h-12 rounded-full bg-amber-400/10 border border-amber-400/20 flex items-center justify-center mx-auto mb-4">
          <TriangleAlert className="w-6 h-6 text-amber-400" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-white mb-2">Something went wrong</h1>
        <p className="text-sm text-silver-600 mb-6 leading-relaxed">
          An unexpected error interrupted this page. Your account and scans are safe — try
          again, and if it keeps happening please{' '}
          <Link href="/contact" className="text-accent hover:underline">tell us</Link>.
        </p>
        {error.digest && (
          <p className="text-xs text-silver-600 mb-5">
            Error reference: <code className="font-mono bg-surface px-1.5 py-0.5 rounded">{error.digest}</code>
          </p>
        )}
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <button
            onClick={reset}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-depth-bg text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Try again
          </button>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-white/[0.08] text-sm font-medium text-silver-700 hover:border-accent hover:text-accent transition-all focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <Home className="w-3.5 h-3.5" aria-hidden="true" />
            Back to home
          </Link>
        </div>
      </div>
    </main>
  )
}
