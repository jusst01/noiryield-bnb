import { handleOneClickStatus } from '@/lib/oneclick-proxy';

export const runtime = 'nodejs';

export async function GET(req: Request): Promise<Response> {
  return handleOneClickStatus(req);
}
