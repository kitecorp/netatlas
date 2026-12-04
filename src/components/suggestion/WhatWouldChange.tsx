import type { ReactNode } from 'react';
import { callersText, CANNOT_TELL_HEADING, firstTen, NO_ENFORCER_TEXT, type EveryCaller, type PolicyEffect } from '@/model/policy-effect';

/** One list of what would change: its first ten entries and how many more it holds, or `None.`. */
function EffectList<T>({ title, items, item }: { title: string; items: readonly T[]; item: (t: T) => ReactNode }) {
  const { shown, more } = firstTen(items);
  return (
    <div className="effect-list">
      <h4>{title}</h4>
      {shown.length ? <ul>{shown.map(item)}</ul> : <p className="muted">None.</p>}
      {more ? <p className="muted">{more}</p> : null}
    </div>
  );
}

/** An entry and, in an element of its own, what netatlas adds about it. */
const Entry = ({ text, note }: { text: string; note: string | null }) => (
  <li>
    <span>{text}</span>
    {note ? <span className="effect-note">{note}</span> : null}
  </li>
);

/**
 * What creating the draft would change, worked out again on every edit (policyEffect). Istio's measured calls are listed
 * only where netatlas holds a 24-hour answer recent enough to judge by, `measured` (measuredPairs), so an empty list
 * means none; where netatlas may not read the NetworkPolicies, the line that says so stands in place of the lists,
 * which are empty then.
 */
export function WhatWouldChange({ effect, measured }: { effect: PolicyEffect; measured: boolean }) {
  // An array is the callers it would refuse; otherwise every other workload may call it now, and the draft names who still may.
  // Array.isArray does not narrow a readonly array out of the union, so the other form is named here.
  const every = Array.isArray(effect.callers) ? null : (effect.callers as EveryCaller);
  // The callers outside the cluster come last, as the addresses do under the destinations.
  const outside = effect.outsideCallers ? [effect.outsideCallers] : [];
  return (
    <section className="effect" aria-labelledby="effect-title">
      <h3 className="effect-title" id="effect-title">
        What would change
      </h3>
      {effect.noEnforcer ? <p className="note note-warn">{NO_ENFORCER_TEXT}</p> : null}
      {effect.notEnforced ? <p className="note note-warn">{effect.notEnforced}</p> : null}
      {effect.cannotRead ? (
        <p className="muted">{effect.cannotRead}</p>
      ) : (
        <div className="effect-lists">
          {every ? (
            <div className="effect-list">
              <h4>Callers it would refuse</h4>
              <p>{callersText(every)}</p>
              {outside.map((c) => (
                <p key={c}>{c}</p>
              ))}
            </div>
          ) : (
            <EffectList title="Callers it would refuse" items={[...(effect.callers as readonly string[]), ...outside]} item={(c) => <li key={c}>{c}</li>} />
          )}
          <EffectList title="Destinations it could no longer reach" items={effect.destinations} item={(d) => <Entry key={`${d.text} ${d.note ?? ''}`} text={d.text} note={d.note} />} />
          <EffectList title="Calls Kubescape saw that it would refuse" items={effect.seenRefused} item={(c) => <li key={c}>{c}</li>} />
          {measured ? (
            <EffectList
              title="Calls Istio measured in the last 24 hours that it would refuse"
              items={effect.measuredRefused}
              item={(m) => <Entry key={`${m.pair} ${m.text}`} text={m.pair} note={m.text} />}
            />
          ) : null}
          <EffectList title="What the mesh needs and would lose" items={effect.meshGaps} item={(g) => <li key={g}>{g}</li>} />
          {/* Only a rule netatlas does not evaluate fills this list, so a cluster without one shows nothing of it. */}
          {effect.cannotTell.length ? <EffectList title={CANNOT_TELL_HEADING} items={effect.cannotTell} item={(n) => <li key={n}>{n}</li>} /> : null}
        </div>
      )}
    </section>
  );
}
