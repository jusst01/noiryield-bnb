import { NextResponse } from 'next/server';
import { getVaultCounters } from '@/lib/vault-counters';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const counters = await getVaultCounters();
    return NextResponse.json(counters, {
      status: 200,
      headers: { 'cache-control': 'no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'CountersSyncFailed',
        message:
          err instanceof Error ? err.message : 'Failed to read vault counters.',
      },
      { status: 502 },
    );
  }
}
