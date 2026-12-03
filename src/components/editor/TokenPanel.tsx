import type { Session, WriteAs } from '@/editor/session';

/** What the panel says for a change to a policy the cluster has, and for a create of one it does not have yet. */
const WORDS = {
  edit: { what: 'change this policy', netatlas: "Apply with netatlas's account", token: 'Apply with my own token', sending: 'Applying' },
  create: { what: 'create this policy', netatlas: "Create with netatlas's account", token: 'Create with my own token', sending: 'Creating' },
} as const;

const HINT_ID = 'token-hint';
const GOES_TO_ID = 'token-goes-to';
const NETATLAS_ACCOUNT_ID = 'netatlas-account';

export interface TokenPanelProps {
  readonly mode: Session['mode'];
  /**
   * True in mode writer to a person who may change things with netatlas's own account (offersNetatlasAccount), where
   * that account may write too; otherwise only the person's token writes.
   */
  readonly offersNetatlas: boolean;
  readonly token: string;
  readonly hint: string;
  /** Where a token of the person's own goes (tokenDestination), a line of its own under the hint. */
  readonly tokenGoesTo: string;
  /** The account of the write on its way, whose button says so; null while none is. */
  readonly sending: WriteAs | null;
  /** False when Apply or the create is not offered now (both sides open, a cluster netatlas cannot reach, a name Kubernetes refuses). */
  readonly allowed: boolean;
  readonly onToken: (token: string) => void;
  readonly onCancel: () => void;
  readonly onApply: (as: WriteAs) => void;
}

/**
 * Asks for the person's own token, which the editor sends in one request body only and keeps in this
 * tab's memory until then. It is a password field outside any form, so nothing puts it in a URL and the
 * screen shows dots. Browsers may still offer to save a password field whatever `autocomplete` says
 * (MDN, "How to turn off form autocompletion"), so the field also carries the opt-outs 1Password
 * documents (`data-1p-ignore`, developer.1password.com/docs/web/compatible-website-design) and that
 * Bitwarden's extension reads (`data-bwignore`, bitwarden/clients collect-autofill-content.service.ts).
 * Whether a given browser or manager still offers to save it is not checked by any test.
 * Where `offersNetatlas` is set the panel also offers netatlas's own account, which needs no token; the server
 * decides where that account may write, and its refusal stands in the editor's status message, as every refusal does.
 * The field's description is the hint, then the line naming where the token goes; the line on netatlas's account
 * describes its button. The ids are fixed: a page shows one panel at most.
 */
export function TokenPanel({ mode, offersNetatlas, token, hint, tokenGoesTo, sending, allowed, onToken, onCancel, onApply }: TokenPanelProps) {
  const missing = token.trim() === '';
  const words = WORDS[mode];
  const busy = sending !== null;
  return (
    <div className="token-panel">
      {offersNetatlas ? (
        <div className="muted token-text" id={NETATLAS_ACCOUNT_ID}>
          netatlas&apos;s account needs no token: that write uses the rights this install gave netatlas.
        </div>
      ) : null}
      <label className="field">
        <b>Your Kubernetes token</b>
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          // The panel opens from Apply to cluster or Create policy, so the field it asks for takes the focus.
          autoFocus
          aria-describedby={`${HINT_ID} ${GOES_TO_ID}`}
          data-1p-ignore
          data-bwignore
          value={token}
          onChange={(e) => onToken(e.target.value)}
          placeholder="paste the token"
        />
      </label>
      <div className="muted token-text" id={HINT_ID}>
        The write uses your own permissions, so Kubernetes decides whether you may {words.what}. The token is used for this one write and is not stored. <span className="mono token-hint">{hint}</span>
      </div>
      <div className="muted token-text" id={GOES_TO_ID}>
        {tokenGoesTo}
      </div>
      <div className="actions">
        <button type="button" className="button" onClick={onCancel}>
          Cancel
        </button>
        {offersNetatlas ? (
          <button type="button" className="button button-apply" aria-describedby={NETATLAS_ACCOUNT_ID} disabled={busy || !allowed} onClick={() => onApply('netatlas')}>
            {sending === 'netatlas' ? words.sending : words.netatlas}
          </button>
        ) : null}
        <button type="button" className="button button-apply" disabled={missing || busy || !allowed} onClick={() => onApply('token')}>
          {sending === 'token' ? words.sending : words.token}
        </button>
      </div>
    </div>
  );
}
