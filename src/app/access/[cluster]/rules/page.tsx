import type { Metadata } from 'next';
import { AccessPage, accessAt } from '@/components/access/AccessPage';
import { RulesTable } from '@/components/access/RulesTable';
import { rulesRows } from '@/model/access-page';
import { requireSession } from '@/server/signed-in';
import { accessTitle } from '@/server/titles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return accessTitle('rules', (await params).cluster);
}

/**
 * Access's Rules: every rule of Krane's and of this install, and why netatlas did not evaluate one. The page reads the
 * store only; each change of the cluster's resources renders it again.
 */
export default async function AccessRulesPage({ params }: { params: Promise<{ cluster: string }> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const at = accessAt(signedIn, cluster);
  return (
    <AccessPage signedIn={signedIn} cluster={cluster} at={at} tab="rules" renderedAt={new Date().toISOString()}>
      {at.kind === 'read' ? <RulesTable rows={rulesRows(at.result)} /> : null}
    </AccessPage>
  );
}
