'use client';

import { useReducer } from 'react';
import { copyYaml } from '@/components/editor/copy';
import { SelectedYaml } from '@/components/editor/YamlPane';
import { reduce, reviewOf, startCreate } from '@/editor/session';
import type { NetworkPolicyObject } from '@/model/types';

/**
 * Kubescape's policy as YAML, for a suggestion that is not offered: nothing here edits or creates it, and Copy YAML says
 * what the editor's create mode says of a policy not created yet.
 */
export function SuggestedYaml({ policy }: { policy: NetworkPolicyObject }) {
  const [s, dispatch] = useReducer(reduce, policy, startCreate);
  const { yaml, lines } = reviewOf(s.draft);
  return (
    <section className="yaml-pane" aria-labelledby="yaml-title">
      <div className="yaml-head">
        <h3 className="yaml-title" id="yaml-title">
          Draft YAML
        </h3>
        <div className="actions">
          <button type="button" className="button button-primary" onClick={() => copyYaml(yaml, (ok) => dispatch({ type: 'copied', ok }))}>
            Copy YAML
          </button>
        </div>
      </div>
      <div role="status" className="yaml-status">
        {s.message ? <div className={s.message.tone === 'ok' ? 'note note-ok' : 'note note-warn'}>{s.message.text}</div> : null}
      </div>
      {s.message?.select ? <SelectedYaml yaml={yaml} rows={Math.min(lines.length, 20)} /> : null}
      <pre className="yaml">
        {lines.map((l, i) => (
          <span key={i} className="yaml-line">
            {l}
            {'\n'}
          </span>
        ))}
      </pre>
    </section>
  );
}
