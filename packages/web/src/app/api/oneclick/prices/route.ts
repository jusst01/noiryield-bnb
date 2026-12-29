import { handleOneClickPrices } from '@/lib/oneclick-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return handleOneClickPrices();
}
