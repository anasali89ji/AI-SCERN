import type { Metadata } from 'next'
import { SiteNav } from '@/components/SiteNav'
import { SiteFooter } from '@/components/site-footer'
import StatusBoard from '@/components/status/StatusBoard'

export const metadata: Metadata = {
  title: 'System Status — Aiscern',
  description: 'Live operational status for Aiscern AI verification services, API, and infrastructure, read from the /api/health probe.',
  openGraph: {
    title: 'System Status — Aiscern',
    url: 'https://aiscern.com/status',
    siteName: 'Aiscern',
  },
}

export default function StatusPage() {
  return (
    <>
      <SiteNav />
      <main id="main-content" className="min-h-screen bg-surface-deep pt-16">
        <StatusBoard />
      </main>
      <SiteFooter />
    </>
  )
}
