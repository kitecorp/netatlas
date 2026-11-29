import { ChooseCluster } from '@/components/frame/ChooseCluster';

export const dynamic = 'force-dynamic';

/** The findings view shows one cluster at a time, so with All clusters chosen it asks for one. */
export default async function FindingsIndex() {
  return <ChooseCluster view="findings" title="Findings" ask="Choose a cluster to see its findings." renderedAt={new Date().toISOString()} />;
}
