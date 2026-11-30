import type { Session } from '@/editor/session';

/** What the panel says for a change to a policy the cluster has, and for a create of one it does not have yet. */
const WORDS = {
  edit: { what: 'change this policy', button: 'Apply with my token', sending: 'Applying' },
  create: { what: 'create this policy', button: 'Create with my token', sending: 'Creating' },
} as const;

export interface TokenPanelProps {
  readonly mode: Session['mode'];
  readonly token: string;
  readonly hint: string;
  readonly sending: boolean;
  /** False when Apply or the create is not offered now (both sides open, a cluster netatlas cannot reach, a name Kubernetes refuses). */
  readonly allowed: boolean;
  readonly onToken: (token: string) => void;
  readonly onCancel: () => void;
  readonly onApply: () => void;
}

/**
 * Asks for the person's own token, which the editor sends in one request body only and keeps in this
 * tab's memory until then. It is a password field outside any form, so nothing puts it in a URL and the
 * screen shows dots. Browsers may still offer to save a password field whatever `autocomplete` says
 * (MDN, "How to turn off form autocompletion"), so the field also carries the opt-outs 1Password
 * documents (`data-1p-ignore`, developer.1password.com/docs/web/compatible-website-design) and that
 * Bitwarden's extension reads (`data-bwignore`, bitwarden/clients collect-autofill-content.service.ts).
 * Whether a given browser or manager still offers to save it is not checked by any test.
 */
export function TokenPanel({ mode, token, hint, sending, allowed, onToken, onCancel, onApply }: TokenPanelProps) {
  const missing = token.trim() === '';
  const words = WORDS[mode];
  return (
    <div className="token-panel">
      <label className="field">
        <b>Your Kubernetes token</b>
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          // The panel opens from Apply to cluster or Create policy, so the field it asks for takes the focus.
          autoFocus
          aria-describedby="token-hint"
          data-1p-ignore
          data-bwignore
          value={token}
          onChange={(e) => onToken(e.target.value)}
          placeholder="paste the token"
        />
      </label>
      <div className="muted token-text" id="token-hint">
        The write uses your own permissions, so Kubernetes decides whether you may {words.what}. The token is used for this one write and is not stored. <span className="mono token-hint">{hint}</span>
      </div>
      <div className="actions">
        <button type="button" className="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="button button-apply" disabled={missing || sending || !allowed} onClick={onApply}>
          {sending ? words.sending : words.button}
        </button>
      </div>
    </div>
  );
}
