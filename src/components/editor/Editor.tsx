'use client';

import { useEffect, useId, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { AgainstThePolicies } from '@/components/suggestion/AgainstThePolicies';
import { NameField } from '@/components/suggestion/NameField';
import { WhatWouldChange } from '@/components/suggestion/WhatWouldChange';
import { isOpen, policyOf, type RuleInput, type Side } from '@/editor/draft';
import { applyBody, createBody, createdHref, createLines, noAnswerText, reduce, reviewOf, saveState, staleNote, startCreate, startSession, type SessionAction, type WriteAs } from '@/editor/session';
import type { ObservedWorkload } from '@/model/observed';
import type { Coverage } from '@/model/policies';
import { policyEffect } from '@/model/policy-effect';
import { draftNotes, type Suggestion } from '@/model/suggestion';
import type { ClusterResources, NetworkPolicyObject } from '@/model/types';
import { copyYaml } from './copy';
import { CoverageCard } from './CoverageCard';
import { Lock } from './Lock';
import { RuleForm } from './RuleForm';
import { SideColumn, SideHead } from './SideColumn';
import { TokenPanel } from './TokenPanel';
import { YamlPane } from './YamlPane';

const JSON_BODY = { 'Content-Type': 'application/json' } as const;

const never = () => () => {};

/** No notes beside the rows: a policy the cluster has says nothing of where its rules came from. */
const NO_NOTES = { rows: new Map<string, readonly string[]>(), groups: new Map<string, string>() };

/**
 * What the editor needs on Kubescape's suggestion page, where it creates the policy: what policyEffect works out from
 * what the draft would change, and what the page writes beside the rules.
 */
export interface CreateContext {
  /** The workload the policy is for. */
  readonly workload: { readonly id: string; readonly namespace: string; readonly name: string };
  readonly resources: ClusterResources;
  /** Its record as Kubescape saw it; null where netatlas holds no records of the cluster. */
  readonly observed: ObservedWorkload | null;
  /** The pairs of workloads Istio measured in the last 24 hours; null where the cluster names no Prometheus, or its 24-hour answer has not come or is too old to judge by. */
  readonly measured: readonly { readonly from: string; readonly to: string }[] | null;
  readonly suggestion: Pick<Suggestion, 'names' | 'earlierOnly'>;
  /** The names of the NetworkPolicies netatlas holds in the namespace, which the Name field warns of. */
  readonly existing: readonly string[];
}

export interface EditorProps {
  readonly cluster: string;
  /** The policy as the cluster has it, or, with `create`, the policy to create. */
  readonly policy: NetworkPolicyObject;
  readonly coverage: Coverage;
  readonly tokenHint: string;
  /**
   * Where a token of the person's own goes (tokenDestination), which the token panel and the create review say. The page
   * passes the sentence alone: the cluster's entry holds netatlas's own token for a cluster added on the page.
   */
  readonly tokenGoesTo: string;
  readonly reachable: boolean;
  /** Whether the token panel also offers netatlas's own account (offersNetatlasAccount); else only the token. */
  readonly offersNetatlas: boolean;
  /** Set on a suggestion's page: the editor creates the policy, which the cluster does not have yet. */
  readonly create?: CreateContext;
}

/**
 * The editor of one NetworkPolicy. Every edit changes a draft in this tab; nothing leaves it until
 * Copy YAML or the one write. A new render from the server (the change stream) hands the cluster's
 * version to the session, which follows it while the draft has no changes and otherwise says the
 * cluster moved on. In create mode the draft is Kubescape's suggestion, named in a field of its own,
 * and what it would change is worked out again on every edit.
 */
export function Editor({ cluster, policy, coverage, tokenHint, tokenGoesTo, reachable, offersNetatlas, create }: EditorProps) {
  const [s, dispatch] = useReducer(reduce, policy, create ? startCreate : startSession);
  const [sending, setSending] = useState<WriteAs | null>(null);
  const status = useRef<HTMLDivElement>(null);
  // The heads name the sides and the coverage card for assistive technology.
  const ids = useId();
  // The server cannot know, so it renders Apply as not offered; the browser says whether the page is a secure context.
  const secure = useSyncExternalStore(never, () => window.isSecureContext, () => false);
  const editing = create === undefined;
  // A policy not created yet has no version in the cluster to follow.
  useEffect(() => {
    if (editing) dispatch({ type: 'cluster', policy });
  }, [policy, editing]);
  const { namespace, name } = policy.metadata;
  const review = reviewOf(s.draft, s.latest ?? undefined);
  const save = saveState(s, reachable, secure);
  const stale = staleNote(s);
  const formSide = s.form && s.menu ? (s.menu.split(':')[0] as Side) : undefined;
  const effect = useMemo(() => create && policyEffect(create.resources, create.workload.id, policyOf(s.draft), create.observed, create.measured), [create, s.draft]);
  const notes = useMemo(() => (create ? draftNotes(s.draft, create.suggestion) : NO_NOTES), [create, s.draft]);
  const [title = '', ...lines] = create ? createLines(s, cluster, tokenGoesTo) : [];

  const copy = () => copyYaml(review.yaml, (ok) => dispatch({ type: 'copied', ok }));

  const apply = async (as: WriteAs) => {
    setSending(as);
    try {
      const url = `/api/clusters/${encodeURIComponent(cluster)}/namespaces/${encodeURIComponent(namespace)}/networkpolicies`;
      // A create is a POST, which Kubernetes refuses for a name that exists; a change is a PUT of the version it began from.
      // What a create sends is kept, since the draft stays live while the request is on its way.
      const sent = createBody(s, as);
      const res = editing
        ? await fetch(`${url}/${encodeURIComponent(name)}`, { method: 'PUT', headers: JSON_BODY, body: JSON.stringify(applyBody(s, as)) })
        : await fetch(url, { method: 'POST', headers: JSON_BODY, body: JSON.stringify(sent) });
      const answer = (await res.json().catch(() => ({}))) as { policy?: NetworkPolicyObject; name?: string; message?: string };
      const done: SessionAction | null = !res.ok
        ? null
        : editing
          ? answer.policy
            ? { type: 'applied', policy: answer.policy }
            : null
          : answer.name
            ? { type: 'created', name: sent.name, spec: sent.spec }
            : null;
      if (done) {
        dispatch(done);
        // The panel and its button go away, so the focus moves to the message that says what happened.
        requestAnimationFrame(() => status.current?.focus());
      } else dispatch({ type: 'refused', message: answer.message ?? noAnswerText(s) });
    } catch {
      dispatch({ type: 'refused', message: noAnswerText(s) });
    } finally {
      setSending(null);
    }
  };

  const sideProps = (side: Side) => ({
    side,
    draft: s.draft,
    ns: namespace,
    notes,
    // The menu that opened the form stays set, so the form knows its side; it is not drawn behind the form.
    menu: s.form ? null : s.menu,
    onMenu: (menu: string | null) => dispatch({ type: 'menu', menu }),
    onAdd: (input: RuleInput) => dispatch({ type: 'add', side, input }),
    onForm: (form: RuleInput) => {
      dispatch({ type: 'menu', menu: `${side}:${form.group}` });
      dispatch({ type: 'form', form });
    },
    onRemove: (id: string) => dispatch({ type: 'remove', side, id }),
  });

  return (
    <>
      {create && effect ? (
        <>
          <AgainstThePolicies cluster={cluster} workload={create.workload} effect={effect} />
          <NameField cluster={cluster} namespace={namespace} name={s.name} existing={create.existing} onName={(n) => dispatch({ type: 'name', name: n })} />
        </>
      ) : (
        <div className="editor-intro">
          <div className="editor-intro-text">
            <h2 className="editor-title">{name}</h2>
            <div className="muted">Click a lock to open or restrict a side. Nothing reaches the cluster until you review and save.</div>
          </div>
          <a className="button button-link" href={`/map/${encodeURIComponent(cluster)}?q=${encodeURIComponent(name)}`}>
            Show on the map
          </a>
        </div>
      )}
      {/* The parts come in the order a call takes, the order a narrow canvas stacks them in and a screen reader reads
          them; a wider canvas places them on its grid beside each other, each head over its part. */}
      <div className="canvas-box" data-editor-canvas="">
        <div className="canvas">
          <SideHead side="in" open={isOpen(s.draft, 'in')} titleId={`${ids}-in`} />
          <SideColumn {...sideProps('in')} labelledBy={`${ids}-in`} />
          <Lock side="in" open={isOpen(s.draft, 'in')} onToggle={() => dispatch({ type: 'toggle', side: 'in' })} />
          <div className="canvas-middle-title" id={`${ids}-pods`}>
            The pods this policy covers
          </div>
          <CoverageCard cluster={cluster} kind="NetworkPolicy" namespace={namespace} name={s.name} coverage={coverage} labelledBy={`${ids}-pods`} />
          <Lock side="out" open={isOpen(s.draft, 'out')} onToggle={() => dispatch({ type: 'toggle', side: 'out' })} />
          <SideHead side="out" open={isOpen(s.draft, 'out')} titleId={`${ids}-out`} />
          <SideColumn {...sideProps('out')} labelledBy={`${ids}-out`} />
        </div>
      </div>
      {create && effect ? <WhatWouldChange effect={effect} measured={create.measured !== null} /> : null}
      <YamlPane
        create={effect ? { title, warnings: effect.meshGaps, lines } : null}
        reviewing={s.phase === 'reviewing'}
        changes={review.changes}
        changed={review.changed > 0}
        yaml={review.yaml}
        lines={review.lines}
        diff={review.diff}
        save={save}
        message={s.message}
        messageHref={createdHref(s, cluster)}
        stale={stale}
        statusRef={status}
        onRestart={() => dispatch({ type: 'restart' })}
        onDiscard={() => dispatch({ type: 'discard' })}
        onReview={() => dispatch({ type: 'review' })}
        onBack={() => dispatch({ type: 'back' })}
        onCopy={copy}
        onApply={() => dispatch({ type: 'token-panel', open: true })}
      >
        {s.tokenOpen && s.phase === 'reviewing' ? (
          <TokenPanel
            mode={s.mode}
            offersNetatlas={offersNetatlas}
            token={s.token}
            hint={tokenHint}
            tokenGoesTo={tokenGoesTo}
            sending={sending}
            allowed={save.apply}
            onToken={(token) => dispatch({ type: 'token', token })}
            onCancel={() => dispatch({ type: 'token-panel', open: false })}
            onApply={(as) => void apply(as)}
          />
        ) : null}
      </YamlPane>
      {s.form && formSide ? (
        <RuleForm
          side={formSide}
          form={s.form}
          ns={namespace}
          onChange={(form) => dispatch({ type: 'form', form })}
          group={s.form.group}
          onCancel={() => dispatch({ type: 'menu', menu: null })}
          onSubmit={() => s.form && dispatch({ type: 'add', side: formSide, input: s.form })}
        />
      ) : null}
    </>
  );
}
