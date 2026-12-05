'use client';

import { useRouter } from 'next/navigation';
import { createContext, use, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { NO_ANSWER, reasonIn } from '@/components/sign-in/sending';
import { ownContextSentence, removalCommands } from '@/model/add-cluster';

/** Tells the overview that a cluster was removed, so it shows what the removal left. */
const Removed = createContext<(cluster: string) => void>(() => undefined);

/**
 * What each removal on this page left, above the table, with the commands that remove what netatlas made in that
 * cluster. It holds them above the rows: the row a removal started from goes when the page renders again
 * without the cluster, and the commands must stay. The newest takes the focus, since the button that removed it is gone.
 * `kubescapeNamespace` is the settings' namespace of Kubescape, where the setup made the log Role the commands remove.
 */
export function RemovedClusters({ kubescapeNamespace, children }: { kubescapeNamespace: string; children: ReactNode }) {
  const [removed, setRemoved] = useState<readonly string[]>([]);
  const newest = useRef<HTMLDivElement>(null);
  const onRemoved = useCallback((cluster: string) => setRemoved((before) => [cluster, ...before.filter((c) => c !== cluster)]), []);
  useEffect(() => newest.current?.focus(), [removed]);
  return (
    <Removed value={onRemoved}>
      {removed.map((cluster, i) => (
        <div key={cluster} ref={i === 0 ? newest : undefined} tabIndex={-1} className="notice grant-hint">
          <p>netatlas forgot {cluster}. What it made there stays until someone with admin there runs:</p>
          <p>{ownContextSentence(cluster)}</p>
          <pre className="command">
            <code>{removalCommands(kubescapeNamespace).join('\n')}</code>
          </pre>
        </div>
      ))}
      {children}
    </Removed>
  );
}

/** Asks netatlas to forget a cluster: null once it did, else why not. */
async function removal(cluster: string): Promise<string | null> {
  try {
    const answer = await fetch(`/api/clusters/${encodeURIComponent(cluster)}`, { method: 'DELETE', cache: 'no-store' });
    return answer.status === 204 ? null : await reasonIn(answer);
  } catch {
    return NO_ANSWER;
  }
}

/**
 * Remove, on the row of a cluster added on the page. It asks first, in the page: a removal stops the reading of the
 * cluster for everyone signed in, and what netatlas made there stays. The question is a modal dialog, so the browser
 * keeps the focus in it, Escape closes it and the focus goes back to Remove; its first button, Cancel, takes the focus.
 * A refusal stays in the dialog, and Remove can be pressed again. While the request runs the dialog stays open, so that
 * its answer is shown and read: a refusal put into a closed dialog's alert is neither.
 */
export function RemoveCluster({ cluster }: { cluster: string }) {
  const onRemoved = use(Removed);
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [message, setMessage] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const busy = useRef(false);

  const ask = () => {
    setMessage(null);
    dialog.current?.showModal();
  };
  const remove = async () => {
    if (busy.current) return;
    busy.current = true;
    setRemoving(true);
    setMessage(null);
    const refused = await removal(cluster);
    busy.current = false;
    setRemoving(false);
    if (refused !== null) {
      setMessage(refused);
      // The browser lets a page keep its dialog open through an Escape only when a click or another key came before it,
      // so a second Escape while the request ran closed it: it opens again, with the refusal in it.
      if (dialog.current?.open === false) dialog.current.showModal();
      return;
    }
    dialog.current?.close();
    onRemoved(cluster);
    // The overview renders again without the cluster; its live status would do so within seconds anyway.
    router.refresh();
  };
  return (
    <>
      {/* The row shows Remove under the cluster's name; a screen reader, which reaches the button with no row header,
      hears whose it is. */}
      <button type="button" className="button" onClick={ask} aria-label={`Remove ${cluster}`}>
        Remove
      </button>
      <dialog
        ref={dialog}
        className="dialog"
        aria-labelledby={title}
        onCancel={(event) => {
          if (busy.current) event.preventDefault();
        }}
      >
        <h2 id={title} className="dialog-title">
          Remove {cluster}?
        </h2>
        <p>
          netatlas stops reading {cluster} and forgets it, for everyone signed in. What it made in {cluster} stays: the page then shows the commands that remove it.
        </p>
        {message ? (
          <p role="alert" className="note note-warn">
            {message}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button type="button" className="button" disabled={removing} onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="button" className="button button-apply" onClick={remove}>
            {removing ? 'Removing' : 'Remove'}
          </button>
        </div>
      </dialog>
    </>
  );
}
