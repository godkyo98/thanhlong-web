import { NextResponse } from 'next/server';

const UPSTREAM_CODES_URL = 'https://codes-backend-prod.wwmcodes.workers.dev/v1/codes';

export async function GET(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const forceRefresh = searchParams.get('refresh') === '1';

        const upstreamRes = await fetch(
            UPSTREAM_CODES_URL,
            forceRefresh
                ? { cache: 'no-store', headers: { 'User-Agent': 'ThanhLong-Web/1.0' } }
                : { next: { revalidate: 300 }, headers: { 'User-Agent': 'ThanhLong-Web/1.0' } }
        );

        if (!upstreamRes.ok) {
            return NextResponse.json(
                { ok: false, error: `Upstream returned ${upstreamRes.status}` },
                { status: 502 }
            );
        }

        const data = await upstreamRes.json();
        return NextResponse.json({
            ok: true,
            updatedAt: data?.updatedAt || null,
            active: Array.isArray(data?.active) ? data.active : [],
            expired: Array.isArray(data?.expired) ? data.expired : [],
            source: 'codes.yar.gg',
            fetchedAt: new Date().toISOString(),
        });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to fetch giftcodes';
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
}
