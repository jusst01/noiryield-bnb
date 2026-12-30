import { handleMainnetZapGet, handleMainnetZapPost } from '@/lib/mainnet-zap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return handleMainnetZapGet();
}

export async function POST(req: Request): Promise<Response> {
  return handleMainnetZapPost(req);
}
