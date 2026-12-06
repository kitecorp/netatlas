import type { Metadata } from 'next';
import { PoliciesView } from '@/components/policies/PoliciesView';
import { firstValue } from '@/model/flow';
import { viewTitle } from '@/model/page-title';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: viewTitle('policies') };

/** Every cluster's policies, grouped by cluster. */
export default async function Policies({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const signedIn = await requireSession();
  const { q } = await searchParams;
  return <PoliciesView signedIn={signedIn} query={firstValue(q) ?? ''} renderedAt={new Date().toISOString()} />;
}
