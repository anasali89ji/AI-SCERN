'use client'

/**
 * B-08 — global error boundary.
 *
 * This catches errors thrown by the ROOT layout itself (errors that
 * app/error.tsx cannot catch because the layout is what failed). Next.js
 * requires this component to render its own <html> and <body>. Styles are
 * inlined deliberately: the global stylesheet may not be reachable when the
 * app shell itself is broken.
 */

import { useEffect } from 'react'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('[aiscern:global-error]', error)
  }, [error])

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          background: '#141414',
          color: '#E5E5E5',
          fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '4rem 1rem 1rem 1rem',
        }}
      >
        <main style={{ maxWidth: 460, width: '100%', textAlign: 'center', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 12, padding: 32, background: '#1a1a1a' }}>
          <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 8 }}>Something went wrong</h1>
          <p style={{ fontSize: 14, color: '#9a9a9a', marginBottom: 20, lineHeight: 1.6 }}>
            A critical error broke the application shell. Trying again usually fixes it —
            if it persists, please contact us at contact@aiscern.com.
          </p>
          {error.digest && (
            <p style={{ fontSize: 12, color: '#6b6b6b', marginBottom: 16 }}>
              Error reference: <code style={{ fontFamily: 'monospace' }}>{error.digest}</code>
            </p>
          )}
          <button
            onClick={reset}
            style={{
              padding: '10px 24px', borderRadius: 8, background: '#2BEE34', color: '#141414',
              fontWeight: 600, border: 'none', cursor: 'pointer', fontSize: 14,
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  )
}
