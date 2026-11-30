import { nameHint } from '@/editor/session';
import { isKubernetesName } from '@/model/format';
import { policyHref } from '@/model/policies';

export interface NameFieldProps {
  readonly cluster: string;
  readonly namespace: string;
  readonly name: string;
  /** The names of the NetworkPolicies netatlas holds in the namespace. */
  readonly existing: readonly string[];
  readonly onName: (name: string) => void;
}

/** The name the create sends, filled with the one Kubescape gave the policy, and what netatlas says of it under the field. */
export function NameField({ cluster, namespace, name, existing, onName }: NameFieldProps) {
  const hint = nameHint(name, namespace, existing);
  // The model names the words of the hint that open the policy of that name; the rest of the sentence stays text.
  const at = hint?.open ? hint.text.lastIndexOf(hint.open) : -1;
  return (
    <div className="field name-field">
      <label className="field">
        <b>Name</b>
        <input
          className="mono"
          value={name}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!isKubernetesName(name)}
          {...(hint ? { 'aria-describedby': 'name-hint' } : {})}
          onChange={(e) => onName(e.target.value)}
        />
      </label>
      {hint ? (
        <div className={hint.open ? 'muted name-hint' : 'field-bad'} id="name-hint">
          {hint.open && at >= 0 ? (
            <>
              {hint.text.slice(0, at)}
              <a href={policyHref(cluster, { kind: 'NetworkPolicy', namespace, name })}>{hint.open}</a>
              {hint.text.slice(at + hint.open.length)}
            </>
          ) : (
            hint.text
          )}
        </div>
      ) : null}
    </div>
  );
}
