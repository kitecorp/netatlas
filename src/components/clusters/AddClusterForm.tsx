'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NOT_A_LABEL, shownLine, type ShownLine } from '@/model/add-cluster';
import { NO_ANSWER, reasonIn, useWhere, whereInBrowser } from '@/components/sign-in/sending';

const JSON_BODY = { 'Content-Type': 'application/json' } as const;

const NEEDS_HTTPS = 'netatlas takes a kubeconfig only over https, or on http://localhost through kubectl port-forward.';
const endedEarly = (cluster: string) => `netatlas stopped answering before the setup ended. Open the overview to see whether it reads ${cluster}.`;

/**
 * Calls `each` with each line of `body` as it arrives. A last piece with no newline is a line the server never ended,
 * cut by a lost connection, and is dropped: the setup's own lines all end with one.
 */
async function readLines(body: ReadableStream<Uint8Array>, each: (line: string) => void): Promise<void> {
  const reader = body.getReader();
  // stream: a character split across two chunks is decoded once both have come.
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) if (line !== '') each(line);
  }
}

/**
 * Sends one setup and shows each line of its answer as it comes (shownLine decides how). A refusal before the setup
 * starts is a `{ message }`, shown as a failed result; so is an answer that ended before its result.
 */
async function setUp(cluster: string, body: string, signal: AbortSignal, show: (line: ShownLine) => void): Promise<void> {
  let answer: Response;
  try {
    answer = await fetch('/api/clusters', { method: 'POST', headers: JSON_BODY, body, cache: 'no-store', signal });
  } catch {
    return show({ text: NO_ANSWER, result: 'failed' });
  }
  if (!answer.ok || answer.body === null) return show({ text: await reasonIn(answer), result: 'failed' });
  let ended = false;
  try {
    await readLines(answer.body, (line) => {
      const shown = shownLine(line);
      if (shown.result !== null) ended = true;
      show(shown);
    });
  } catch {
    // The connection broke: what came before stays shown, and the line below says the result never came.
  }
  if (!ended) show({ text: endedEarly(cluster), result: 'failed' });
}

/** The form's id, which names it for the Set up button outside it. */
const FORM = 'add-cluster-form';

/**
 * The form that adds a cluster from a pasted kubeconfig, or sets one up again (`name` filled in). The kubeconfig and the
 * token are read when the form is sent, put in that one request's body and nowhere else, and both fields are emptied
 * when the setup ends, set up or failed. Neither keeps a history or is spell-checked: some browsers send the text they
 * check to a server. The token box is a password field outside the form element, as the editor's token field is, so no
 * browser offers to save it; Set up and the box come after the form, Set up naming the form by its id. The form sends
 * nothing unless the page may send a credential (canSendPassword), as the sign-in does. Each line of the setup and its
 * result are announced as they come, and the focus stays where the person left it.
 */
export function AddClusterForm({ name }: { name: string }) {
  const where = useWhere();
  const [lines, setLines] = useState<readonly string[]>([]);
  const [result, setResult] = useState<ShownLine | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Each try mounts the message anew, so a screen reader reads it again when the same words come back.
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const kubeconfigField = useRef<HTMLTextAreaElement>(null);
  const tokenField = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);

  // A person who leaves the page ends the request, which stops the setup before its next step.
  useEffect(() => () => request.current?.abort(), []);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    setAttempt((n) => n + 1);
    if (whereInBrowser() === 'kept') {
      setMessage(NEEDS_HTTPS);
      return;
    }
    const form = new FormData(event.currentTarget);
    const cluster = String(form.get('name') ?? '').trim();
    const body = JSON.stringify({ name: cluster, kubeconfig: String(form.get('kubeconfig') ?? ''), token: (tokenField.current?.value ?? '').trim() });
    busy.current = true;
    setSending(true);
    setMessage(null);
    setLines([]);
    setResult(null);
    const stop = new AbortController();
    request.current = stop;
    try {
      await setUp(cluster, body, stop.signal, (shown) => (shown.result === null ? setLines((before) => [...before, shown.text]) : setResult(shown)));
    } finally {
      if (kubeconfigField.current) kubeconfigField.current.value = '';
      if (tokenField.current) tokenField.current.value = '';
      busy.current = false;
      setSending(false);
    }
  };

  const shown = message ?? (where === 'kept' ? NEEDS_HTTPS : null);
  return (
    <>
      <div className="add-form">
        {/* method="post": should a browser send the form itself, the paste goes in a body, never in the address. */}
        <form id={FORM} method="post" onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="add-name">
              <b>Name</b>
            </label>
            <input id="add-name" name="name" className="mono" defaultValue={name} required maxLength={63} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby="add-name-hint" />
            <p id="add-name-hint" className="field-hint muted">
              {NOT_A_LABEL}
            </p>
          </div>
          <div className="field">
            <label htmlFor="add-kubeconfig">
              <b>Kubeconfig</b>
            </label>
            <textarea
              ref={kubeconfigField}
              id="add-kubeconfig"
              name="kubeconfig"
              required
              rows={12}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              data-1p-ignore
              data-bwignore
              aria-describedby="add-kubeconfig-hint"
            />
            <div id="add-kubeconfig-hint" className="grant-hint field-hint muted">
              <p>One cluster&apos;s, with its credential written in it, as this command prints it:</p>
              <pre className="command">
                <code>kubectl config view --minify --flatten --context &lt;context&gt;</code>
              </pre>
            </div>
          </div>
        </form>
        <div className="field">
          <label htmlFor="add-token">
            <b>Token (used instead of the kubeconfig&apos;s own login)</b>
          </label>
          <input ref={tokenField} id="add-token" type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-bwignore aria-describedby="add-token-hint" />
          <div id="add-token-hint" className="grant-hint field-hint muted">
            <p>On EKS, this command prints one, good for 15 minutes:</p>
            <pre className="command">
              <code>aws eks get-token --cluster-name &lt;name&gt; --region &lt;region&gt; --query status.token --output text</code>
            </pre>
            <p>On GKE, this one:</p>
            <pre className="command">
              <code>gcloud auth print-access-token</code>
            </pre>
            <p>For a cluster with netatlas&apos;s access mode, this one, good for 10 minutes:</p>
            <pre className="command">
              <code>kubectl --context &lt;cluster-to-read&gt; -n netatlas-access create token netatlas --duration 10m</code>
            </pre>
          </div>
        </div>
        {shown ? (
          <div key={attempt} role="alert" className="note note-warn">
            {shown}
          </div>
        ) : null}
        <button type="submit" form={FORM} className="button button-primary" disabled={where === 'server'}>
          {sending ? 'Setting up' : 'Set up'}
        </button>
      </div>
      {/* In the page before the first line comes, so each line added to it is announced. */}
      <div className="setup-answer" aria-live="polite">
        {lines.length ? (
          <ol className="plain-list setup-steps" aria-label="Setup steps">
            {lines.map((text, i) => (
              // The lines only grow, and two may read the same, so each is known by its place.
              <li key={i}>{text}</li>
            ))}
          </ol>
        ) : null}
        {result ? <p className={result.result === 'set up' ? 'note note-ok' : 'note note-warn'}>{result.text}</p> : null}
      </div>
    </>
  );
}
