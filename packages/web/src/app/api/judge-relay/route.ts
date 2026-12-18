import { handleJudgeRelay } from '@/lib/judge-relay';

export const runtime = 'nodejs';

export async function POST(req: Request): Promise<Response> {
  return handleJudgeRelay(req);
}
