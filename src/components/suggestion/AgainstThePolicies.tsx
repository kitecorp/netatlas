import { CILIUM_ADDS_UP, POLICIES_ADD_UP, selectedByParts, type PolicyEffect } from '@/model/policy-effect';

/**
 * Above the editor: the NetworkPolicies that select the workload now, each linking to its editor, that a create adds to
 * them and to the Cilium policies that select it too, and the mesh's
 * sentences, which warn before anything is created and leave Create policy offered: the person decides. Where netatlas
 * may not read the NetworkPolicies, the line that says so stands in place of who selects the workload.
 */
export function AgainstThePolicies({
  cluster,
  workload,
  effect,
}: {
  cluster: string;
  workload: { readonly namespace: string; readonly name: string };
  effect: PolicyEffect;
}) {
  return (
    <>
      <div className="suggestion-head">
        <p>
          {effect.cannotRead ??
            selectedByParts(cluster, workload, effect.selectedBy).map((part, i) =>
              part.href ? (
                <a key={i} href={part.href}>
                  {part.text}
                </a>
              ) : (
                part.text
              ),
            )}
        </p>
        <p className="muted">{POLICIES_ADD_UP}</p>
        {effect.ciliumAddsUp ? <p className="muted">{CILIUM_ADDS_UP}</p> : null}
      </div>
      {effect.meshGaps.length ? (
        <div className="suggestion-head" role="alert">
          {effect.meshGaps.map((g) => (
            <p key={g} className="note note-warn">
              {g}
            </p>
          ))}
        </div>
      ) : null}
    </>
  );
}
