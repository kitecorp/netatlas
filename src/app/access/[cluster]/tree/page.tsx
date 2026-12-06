import type { Metadata } from 'next';
import { AccessPage, accessAt } from '@/components/access/AccessPage';
import { AccessTree } from '@/components/access/AccessTree';
import { accessFilter, accessTabHref } from '@/model/access-page';
import { treeOf } from '@/model/access-tree';
import { firstValue } from '@/model/span';
import { requireSession } from '@/server/signed-in';
import { accessTitle } from '@/server/titles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return accessTitle('tree', (await params).cluster);
}

/**
 * Access's Tree: who may do what in each namespace, with the line the URL names read back as a sentence. The page reads
 * the store only; each change of the cluster's resources renders it again.
 */
export default async function AccessTreePage({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const address = await searchParams;
  // The Tree filters by namespace alone, read as the Findings tab reads its `ns`.
  const { namespaces } = accessFilter(address);
  const at = accessAt(signedIn, cluster);
  return (
    <AccessPage signedIn={signedIn} cluster={cluster} at={at} tab="tree" renderedAt={new Date().toISOString()}>
      {at.kind === 'read' ? <AccessTree action={accessTabHref(cluster, 'tree')} view={treeOf(at.result, cluster, firstValue(address.line) ?? null, namespaces)} chosen={namespaces} /> : null}
    </AccessPage>
  );
}
