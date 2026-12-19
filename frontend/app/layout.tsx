import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { GeistSans } from 'geist/font/sans'
import { ClerkClientProvider } from '@/components/ClerkClientProvider'
import { AuthProvider } from '@/components/auth-provider'
import { CookieConsent } from '@/components/CookieConsent'
import { Toaster } from 'sonner'
import './globals.css'
import { MotionProvider } from '@/components/providers/MotionProvider'
import { AnimationPreferenceProvider } from '@/components/AnimationPreferenceContext'
import { Analytics } from '@vercel/analytics/next'

const inter = localFont({
  src: [
    { path: '../public/fonts/inter-400.woff2', weight: '400', style: 'normal' },
    { path: '../public/fonts/inter-700.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-inter',
  display: 'swap',
  fallback: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
})

export const metadata: Metadata = {
  metadataBase: new URL('https://aiscern.com'),
  title: {
    default: 'Enterprise AI Verification Platform | Aiscern',
    template: '%s | Aiscern',
  },
  description: 'Aiscern is an enterprise AI verification platform that helps organizations verify AI-generated, synthetic, and manipulated content across text, image, audio, and video — free detection tools, published accuracy benchmarks, and an enterprise verification API.',
  keywords: [
    'enterprise ai verification','ai content verification','ai authenticity verification',
    'synthetic media verification','multimodal ai verification','ai verification platform',
    'ai detector','free ai detector','ai text detector','chatgpt detector',
    'ai content detector','detect ai generated text','ai writing detector','ai checker',
    'deepfake detector','ai image detector','detect midjourney','detect dall-e',
    'ai face detector','fake image detector','ai audio detector','voice clone detector',
    'ai voice detector','deepfake audio','ai video detector','deepfake video detector',
    'synthetic media detector','aiscern','multimodal ai detector',
  ],
  authors: [{ name: 'Aiscern', url: 'https://aiscern.com' }],
  creator: 'Aiscern',
  publisher: 'Aiscern',
  applicationName: 'Aiscern',
  generator: 'Next.js',
  referrer: 'origin-when-cross-origin',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon-192x192.png', type: 'image/png', sizes: '192x192' },
      { url: '/icon-512x512.png', type: 'image/png', sizes: '512x512' },
    ],
    shortcut: '/favicon.ico',
    apple: { url: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
  },
  manifest: '/site.webmanifest',
  robots: {
    index: true, follow: true,
    googleBot: { index: true, follow: true, 'max-video-preview': -1, 'max-image-preview': 'large', 'max-snippet': -1 },
  },
  openGraph: {
    type: 'website', locale: 'en_US',
    url: 'https://aiscern.com', siteName: 'Aiscern',
    title: 'Enterprise AI Verification Platform | Aiscern',
    description: 'Verify AI-generated, synthetic, and manipulated content across text, image, audio, and video. Free detection tools, published accuracy benchmarks, enterprise API.',
    images: [{ url: 'https://aiscern.com/og-image.png', width: 1200, height: 630, alt: 'Aiscern — Enterprise AI Verification Platform' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Aiscern — Enterprise AI Verification Platform',
    description: 'Verify AI-generated text, images, voice & video. Free detection tools, published benchmarks, enterprise API.',
    images: ['https://aiscern.com/og-image.png'],
    creator: '@aiscern', site: '@aiscern',
  },
  alternates: { canonical: 'https://aiscern.com' },
  category: 'technology',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${GeistSans.variable}`} suppressHydrationWarning>
      <head>
        <meta name="google-site-verification" content="ekcPkUKX1AtBfsRCRULZp5rUgXBRYt60NE4XOFrO5Ds" />
        <meta name="theme-color" content="#141414" />

        {/* ── Critical font preloads — must come before CSS to prevent FOIT ── */}
        <link
          rel="preload"
          href="/fonts/inter-400.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/inter-700.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />

        {/* ── Preconnect for auth only — HF api is not used on homepage load ── */}
        <link rel="preconnect" href="https://clerk.aiscern.com" />
        <link rel="dns-prefetch" href="https://clerk.aiscern.com" />
        <link rel="dns-prefetch" href="https://challenges.cloudflare.com" />
        {/* NOTE: HuggingFace preconnect removed — not used within first 2s */}
        <link rel="dns-prefetch" href="https://generativelanguage.googleapis.com" />
        {/* SoftwareApplication schema — site-wide */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'SoftwareApplication',
            name: 'Aiscern Enterprise AI Verification Platform',
            operatingSystem: 'Web browser',
            applicationCategory: 'UtilitiesApplication',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            description: 'Enterprise AI verification platform with ensemble-based detection for AI-generated, synthetic, and manipulated content across text, image, audio, and video.',
            url: 'https://aiscern.com',
            aggregateRating: {
              '@type': 'AggregateRating',
              ratingValue: '4.5',
              ratingCount: '100',
            },
          })}}
        />
      </head>
      <body className="bg-[#141414] text-[#E5E5E5] antialiased">
        {/* Skip to main content — keyboard accessibility */}
        <a
          href="#main-content"
          aria-label="Skip to main content"
          className="skip-link"
        >
          Skip to main content
        </a>
        <ClerkClientProvider
          publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || ''}
        >
          <AuthProvider>
            <AnimationPreferenceProvider>
              <MotionProvider>
                {children}
                <Toaster richColors position="top-right" />
                <CookieConsent />
              </MotionProvider>
            </AnimationPreferenceProvider>
          </AuthProvider>
        </ClerkClientProvider>
        <Analytics />
      </body>
    </html>
  )
}