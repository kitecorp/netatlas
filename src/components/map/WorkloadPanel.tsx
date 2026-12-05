import { FocusHeading } from '@/components/frame/FocusHeading';
import { LocalTime } from '@/components/frame/LocalTime';
import { KIND_TEXT_LOOK } from '@/components/policies/kind-look';
import type { PanelFindings } from '@/model/findings';
import { count, POLICY_KIND_TEXT } from '@/model/format';
import { protocolLine, protocolNote, SUGGESTS_A_POLICY, type WorkloadDetail, type WorkloadNode } from '@/model/graph';
import type { LayoutChoices } from '@/model/layout-choices';
import type { PanelWaysIn } from '@/model/panel-ways-in';
import { policyHref } from '@/model/policies';
import { workloadHref } from '@/model/workloads-page';
import { KubescapeSection, type KubescapeNote } from './KubescapeSection';
import { PanelGroup } from './PanelGroup';
import { LinesOrEmpty } from './PanelLines';
import { WaysInSection } from './WaysInSection';

/**
 * The workload's critical and high findings on each side, or the state of Kubescape, and the link to its findings
 * page. While Kubescape does not answer, the lines are from an earlier read, so the state line gives its time.
 */
function Findings({ cluster, node, findings }: { cluster: string; node: WorkloadNode; findings: PanelFindings }) {
  return (
    <>
      {findings.state ? (
        <p className="muted panel-state">
          {findings.state}
          {findings.readAt ? (
            <>
              ; findings read at <LocalTime iso={findings.readAt} />
            </>
          ) : null}
        </p>
      ) : null}
      {findings.lines.length ? (
        <ul className="panel-lines findings-pair">
          {findings.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
      <a className="panel-policy" href={workloadHref(cluster, node, 'findings')}>
        {`All findings of ${node.name}`}
      </a>
    </>
  );
}

export interface WorkloadPanelProps {
  readonly cluster: string;
  readonly node: WorkloadNode;
  readonly detail: WorkloadDetail;
  readonly findings: PanelFindings;
  /** Its ways in from outside the cluster, as words and numbers, worked out on the page. */
  readonly waysIn: PanelWaysIn;
  /** The cluster's note on the connections Kubescape saw. */
  readonly kubescape: KubescapeNote;
  /** The layout cookie, which remembers each group folded or open. */
  readonly choices: LayoutChoices;
  /** Whether the map draws the lines Kubescape saw. */
  readonly observedShown: boolean;
}

/**
 * The panel of one workload, in the drawer: a head that stays while the rest scrolls, with its namespace, its name, its
 * kind and pods; then why it is open, the policy Kubescape suggests, and what the NetworkPolicies do to it; then its
 * groups, in the order a person asks: what reaches it from outside the cluster, what may call it, what it may call,
 * what is allowed with no port to draw (only where a rule allows such a call), the policies that select it, its
 * findings, its waypoint, what its egress keeps it from, and what Kubescape saw it do.
 */
export function WorkloadPanel({ cluster, node, detail, findings, waysIn, kubescape, choices, observedShown }: WorkloadPanelProps) {
  const n = detail.selectedBy.length;
  const group = { choices, observedShown };
  return (
    <>
      <div className="drawer-head">
        <div className="nav-sub">namespace {node.namespace}</div>
        <FocusHeading className="panel-title" id="panel-title">
          {node.name}
        </FocusHeading>
        <div className="muted">
          {node.kind} · {count(node.pods, 'pod', 'pods')}
          {node.istioNotEnforced ? ' · Istio not enforced' : ''}
        </div>
      </div>
      <div className="drawer-body">
        {detail.open ? <p className="open-text drawer-open">{detail.open}</p> : null}
        {/* An open workload is pointed at the policy Kubescape suggests once its review is ready. */}
        {detail.open && detail.observed?.offered && detail.suggestion ? (
          <p className="panel-suggests">
            <a href={detail.suggestion.href}>{SUGGESTS_A_POLICY}</a>
          </p>
        ) : null}
        <p className="panel-summary drawer-lead">{detail.summary}</p>
        <PanelGroup id="ways-in" title="Ways in" count={waysIn.count} {...group}>
          <WaysInSection name={node.name} waysIn={waysIn} />
        </PanelGroup>
        <PanelGroup id="may-call-it" title="May call it" count={detail.mayCallIt.length} {...group}>
          <LinesOrEmpty lines={detail.mayCallIt} />
        </PanelGroup>
        <PanelGroup id="it-may-call" title="It may call" count={detail.itMayCall.length} {...group}>
          <LinesOrEmpty lines={detail.itMayCall} />
        </PanelGroup>
        {/* ICMP and other protocols have no port to draw a line for, so they are listed here and nowhere on the map. */}
        {detail.protocols.length ? (
          <PanelGroup id="no-port" title="Allowed with no port" count={detail.protocols.length} {...group}>
            <ul className="panel-lines">
              {/* A row netatlas cannot tell is muted and says why, as a line netatlas cannot tell is in the groups above. */}
              {detail.protocols.map((p, i) => {
                const note = protocolNote(p);
                return (
                  <li key={`${p.side}-${p.peer}-${p.text}-${i}`}>
                    <span className={note === undefined ? undefined : 'line-text-cannot-tell'}>{protocolLine(p)}</span>
                    {note === undefined ? null : <span className="panel-note"> ({note})</span>}
                  </li>
                );
              })}
            </ul>
            <p className="panel-note">Not drawn on the map.</p>
          </PanelGroup>
        ) : null}
        <PanelGroup id="selected-by" title={n ? `Selected by ${count(n, 'policy', 'policies')}` : 'Selected by no policy'} {...group}>
          {n ? (
            <div className="policy-grid">
              {detail.selectedBy.map((r) => (
                <a key={`${r.kind}/${r.namespace}/${r.name}`} className="panel-policy" href={policyHref(cluster, r)}>
                  <span className="mono">{r.name}</span>
                  <span className={KIND_TEXT_LOOK[r.kind]}>{POLICY_KIND_TEXT[r.kind]}</span>
                </a>
              ))}
            </div>
          ) : undefined}
        </PanelGroup>
        <PanelGroup id="findings" title="Findings" {...group}>
          <Findings cluster={cluster} node={node} findings={findings} />
        </PanelGroup>
        {detail.waypoint ? (
          <PanelGroup id="waypoint" title="Waypoint" {...group}>
            <p className="panel-note">{detail.waypoint}</p>
          </PanelGroup>
        ) : null}
        {/* Only a workload its egress keeps from istiod or kube-dns has anything to say here. */}
        {detail.needs.length ? (
          <PanelGroup id="mesh-egress" title="Egress the mesh needs" count={detail.needs.length} {...group}>
            <ul className="panel-lines panel-needs">
              {detail.needs.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </PanelGroup>
        ) : null}
        <PanelGroup id="kubescape-saw" title="Kubescape saw" {...group}>
          <KubescapeSection note={kubescape.note} hints={kubescape.hints} unshown={kubescape.unshown} observed={detail.observed} suggestion={detail.suggestion} />
        </PanelGroup>
      </div>
    </>
  );
}
