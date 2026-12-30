import { NextResponse } from 'next/server';
import { getMainnetVaultMerkleSnapshot, getVaultMerkleSnapshot } from '@/lib/merkle-indexer';
import { getMainnetVaultById } from '@/lib/vault-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parsePositiveInt(raw: string | null): number | undefined {
  if (!raw || !/^\d+$/.test(raw.trim())) return undefined;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

export async function GET(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url);
    const minLeafCount = parsePositiveInt(url.searchParams.get('minLeafCount'));
    const hintBlock = parsePositiveInt(url.searchParams.get('hintBlock'));
    const vaultIdParam = url.searchParams.get('vaultId')?.trim();

    if (vaultIdParam) {
      const entry = getMainnetVaultById(vaultIdParam);
      if (!entry) {
        return NextResponse.json(
          {
            error: 'InvalidVaultId',
            message: 'vaultId must be one of vhusdc-hub, vusdc-core, vusdt-core, or vhusdt-hub.',
          },
          { status: 400 },
        );
      }
      const snapshot = await getMainnetVaultMerkleSnapshot(entry.id, {
        minLeafCount,
        hintBlock,
      });
      return NextResponse.json(snapshot, {
        status: 200,
        headers: { 'cache-control': 'no-store' },
      });
    }

    const snapshot = await getVaultMerkleSnapshot({ minLeafCount, hintBlock });
    return NextResponse.json(snapshot, {
      status: 200,
      headers: {
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'MerkleSyncFailed',
        message: err instanceof Error ? err.message : 'Failed to index vault Merkle leaves.',
      },
      { status: 502 },
    );
  }
}
