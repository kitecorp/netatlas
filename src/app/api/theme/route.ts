import type { NextRequest } from 'next/server';
import { themeResponse } from '@/server/theme';

export const dynamic = 'force-dynamic';

/** The theme switch's form, where the page runs no script: with scripts on, the browser writes the cookie itself. */
export function POST(request: NextRequest): Promise<Response> {
  return themeResponse(request);
}
