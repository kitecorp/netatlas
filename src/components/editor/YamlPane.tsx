import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { DiffLine } from '@/editor/diff';
import type { Message } from '@/editor/session';

/** What the review of a create says before its diff: its title, the mesh's warnings first, then what Create policy does. */
export interface CreateReview {
  readonly title: string;
  readonly warnings: readonly string[];
  readonly lines: readonly string[];
}

/** The pane's words for a change to a policy the cluster has, and for a create of one it does not have yet. */
const WORDS = {
  edit: { review: 'Review and save', apply: 'Apply to cluster' },
  create: { review: 'Review and create', apply: 'Create policy' },
} as const;

export interface YamlPaneProps {
  /** Set in create mode: the review's title and lines before its diff. */
  readonly create: CreateReview | null;
  readonly reviewing: boolean;
  readonly changes: string;
  readonly changed: boolean;
  /** What Copy YAML copies, shown on its own when the browser blocked the copy. */
  readonly yaml: string;
  /** The draft's lines while editing; the line difference while reviewing. */
  readonly lines: readonly string[];
  readonly diff: readonly DiffLine[];
  readonly save: { readonly copy: boolean; readonly apply: boolean; readonly banner: string | null; readonly applyNote: string | null };
  readonly message: Message | null;
  /** The page the message links the whole of, after a create; null otherwise. */
  readonly messageHref: string | null;
  /** Said while the cluster holds a newer version than the one the changed draft began from. */
  readonly stale: string | null;
  /** The status message, which takes the focus after Apply. */
  readonly statusRef: RefObject<HTMLDivElement | null>;
  readonly onRestart: () => void;
  readonly onDiscard: () => void;
  readonly onReview: () => void;
  readonly onBack: () => void;
  readonly onCopy: () => void;
  readonly onApply: () => void;
  /** The token panel, when it is open. */
  readonly children?: ReactNode;
}

const MARK = { same: '  ', added: '+ ', removed: '- ' } as const;

/** The YAML to copy by hand, selected once when it appears; a later render keeps what the person selected. */
export function SelectedYaml({ yaml, rows }: { yaml: string; rows: number }) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.select(), []);
  return <textarea ref={area} className="yaml yaml-select" aria-label="YAML to copy" readOnly value={yaml} rows={rows} onFocus={(e) => e.currentTarget.select()} />;
}

/** The draft as YAML, or while reviewing its line difference from the cluster's version, with what can be done with it. */
export function YamlPane({ create, reviewing, changes, changed, yaml, lines, diff, save, message, messageHref, stale, statusRef, onRestart, onDiscard, onReview, onBack, onCopy, onApply, children }: YamlPaneProps) {
  const words = WORDS[create ? 'create' : 'edit'];
  return (
    <section className="yaml-pane" aria-labelledby="yaml-title">
      <div className="yaml-head">
        <div className="yaml-heading">
          <h3 className="yaml-title" id="yaml-title">
            {reviewing ? (create?.title ?? 'Review before saving') : 'Draft YAML'}
          </h3>
          <div className={changed ? 'yaml-changes warn-text' : 'yaml-changes muted'}>{changes}</div>
        </div>
        {reviewing ? (
          <div className="actions">
            <button type="button" className="button" onClick={onBack}>
              Back to editing
            </button>
            <button type="button" className="button button-primary" disabled={!save.copy} onClick={onCopy}>
              Copy YAML
            </button>
            <button type="button" className="button button-apply-open" disabled={!save.apply} onClick={onApply}>
              {words.apply}
            </button>
            {save.applyNote ? <span className="apply-note warn-text">{save.applyNote}</span> : null}
          </div>
        ) : (
          <div className="actions">
            <button type="button" className="button" onClick={onDiscard}>
              Discard changes
            </button>
            <button type="button" className="button button-primary" onClick={onReview}>
              {words.review}
            </button>
          </div>
        )}
      </div>
      {stale ? (
        <div className="note note-warn">
          {stale}{' '}
          <button type="button" className="button" onClick={onRestart}>
            Start again from the cluster&apos;s version
          </button>
        </div>
      ) : null}
      {reviewing && create ? (
        <>
          {create.warnings.map((w) => (
            <div key={w} className="note note-warn">
              {w}
            </div>
          ))}
          {create.lines.map((l) => (
            <p key={l} className="muted review-line">
              {l}
            </p>
          ))}
        </>
      ) : null}
      {save.banner ? <div className="note note-warn">{save.banner}</div> : null}
      {children}
      <div role="status" className="yaml-status" ref={statusRef} tabIndex={-1}>
        {message ? <div className={message.tone === 'ok' ? 'note note-ok' : 'note note-warn'}>{messageHref ? <a href={messageHref}>{message.text}</a> : message.text}</div> : null}
      </div>
      {message?.select ? (
        // The review's text below is the line difference, with its marks, so the YAML to copy stands alone here.
        <SelectedYaml yaml={yaml} rows={Math.min(lines.length, 20)} />
      ) : null}
      {/* ARIA allows no name on a <pre>, so a heading names the block for screen readers. */}
      <h4 className="visually-hidden">{reviewing ? 'Line difference' : 'Draft YAML'}</h4>
      <pre className="yaml">
        {reviewing
          ? diff.map((l, i) => (
              <span key={i} className={`yaml-line yaml-${l.kind}`}>
                {MARK[l.kind]}
                {l.text}
                {'\n'}
              </span>
            ))
          : lines.map((l, i) => (
              <span key={i} className="yaml-line">
                {l}
                {'\n'}
              </span>
            ))}
      </pre>
    </section>
  );
}
