import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { checkRateLimit } from '@/lib/ratelimit'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params

    // C-02 — this route previously accepted ANY string id with no validation,
    // no rate limit and no existence check: an anonymous loop could pump
    // helpful_count on arbitrary rows or generate unbounded RPC calls.
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Invalid review id' }, { status: 400 })
    }

    // C-02 — 20 votes per hour per IP.
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      ?? req.headers.get('cf-connecting-ip')
      ?? 'unknown'
    const rl = await checkRateLimit('review_vote', ip)
    if (rl.limited) {
      const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000))
      return NextResponse.json(
        { error: 'Too many votes. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } },
      )
    }

    const db = getSupabaseAdmin()
    const { error } = await db.rpc('increment_helpful', { review_id: id })
    if (error) {
      // Fallback: manual increment — only when the review actually exists.
      const { data: current } = await db.from('reviews').select('helpful_count').eq('id', id).single()
      if (!current) {
        return NextResponse.json({ error: 'Review not found' }, { status: 404 })
      }
      await db.from('reviews').update({ helpful_count: (current.helpful_count ?? 0) + 1 }).eq('id', id)
    }
    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: 'Failed' }, { status: 500 })
  }
}
