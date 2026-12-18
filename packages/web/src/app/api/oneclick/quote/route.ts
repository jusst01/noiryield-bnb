import { handleOneClickQuote } from '@/lib/oneclick-proxy';

export const runtime = 'nodejs';

export async function POST(req: Request): Promise<Response> {
  return handleOneClickQuote(req);
}
