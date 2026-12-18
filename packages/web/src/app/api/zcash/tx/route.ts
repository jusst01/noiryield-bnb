import { handleZcashTx } from '@/lib/zcash-tx';

export const runtime = 'nodejs';

export async function GET(req: Request): Promise<Response> {
  return handleZcashTx(req);
}
