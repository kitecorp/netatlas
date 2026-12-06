import type { Metadata } from 'next';
import { AddClusterForm } from '@/components/clusters/AddClusterForm';
import { Frame } from '@/components/frame/Frame';
import { firstValue } from '@/model/flow';
import { pageTitle } from '@/model/page-title';
import { refusedToWrite, requireSession } from '@/server/signed-in';

// The frame shows the store, which changes after the build, so the page renders on every request.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: pageTitle(['Add cluster']) };

/**
 * Adding a cluster from a pasted kubeconfig, and "Set it up again", which opens this page with the name filled in. It
 * belongs to the overview, whose first screen links here, so the views column marks the overview. A person not in
 * login.proxy.writers, who opens it by its address, gets the route's own refusal in place of the lead and the form,
 * since the server would refuse what the form sends.
 */
export default async function AddCluster({ searchParams }: { searchParams: Promise<{ name?: string | string[] }> }) {
  const signedIn = await requireSession();
  const { name } = await searchParams;
  const renderedAt = new Date().toISOString();
  const notAWriter = refusedToWrite(signedIn, 'add');
  return (
    <Frame signedIn={signedIn} view="overview" title="Add cluster" renderedAt={renderedAt}>
      <div className="frame-body">
        <main className="page">
          {notAWriter ? (
            <p className="add-lead">{notAWriter.message}</p>
          ) : (
            <>
              <p className="add-lead">Paste a kubeconfig for the cluster. netatlas uses it once to make its own account there, keeps only that account&apos;s token, and forgets the paste.</p>
              <AddClusterForm name={firstValue(name) ?? ''} />
            </>
          )}
        </main>
      </div>
    </Frame>
  );
}
