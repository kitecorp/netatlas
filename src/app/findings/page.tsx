import type { Metadata } from 'next';
import { ChooseCluster } from '@/components/frame/ChooseCluster';
import { viewTitle } from '@/model/page-title';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: viewTitle('findings') };

/** The findings view shows one cluster at a time, so with All clusters chosen it asks for one. */
export default async function FindingsIndex() {
  const signedIn = await requireSession();
  return <ChooseCluster signedIn={signedIn} view="findings" ask="Choose a cluster to see its findings." renderedAt={new Date().toISOString()} />;
}
