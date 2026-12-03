import { CANNOT_APPLY, CANNOT_CREATE, isKubernetesName, KUBERNETES_NAME_RULE } from '@/model/format';
import { policyHref } from '@/model/policies';
import type { NetworkPolicyObject, NetworkPolicySpec } from '@/model/types';
import { changedCount, changesText, diffLines, type DiffLine } from './diff';
import { addRule, asCreated, baseOf, canSave, draftFromPolicy, draftToCreate, heldOf, policyOf, removeRow, renamed, specOf, toggleSide, type Draft, type RuleInput, type Side } from './draft';
import { forDisplay, toYaml } from './yaml';

// The editor's state between the cluster's version and the one write. The token lives here, in the
// browser tab's memory only: it is cleared after every Apply or create, refused or not, and when the panel closes.
// In create mode the draft is of a policy the cluster does not have yet (Kubescape's suggestion), which the one
// write creates under the name typed in the Name field.

/** `select` asks for the YAML to be shown on its own, ready to select, when the browser blocked the copy. */
export type Message = { readonly tone: 'ok' | 'warn'; readonly text: string; readonly select?: true };

export interface Session {
  readonly draft: Draft;
  readonly phase: 'editing' | 'reviewing';
  /** The open Add rule menu, as `<side>:<group>`. It stays set while the menu's form is open, so the form knows where it adds. */
  readonly menu: string | null;
  readonly form: RuleInput | null;
  readonly tokenOpen: boolean;
  readonly token: string;
  readonly message: Message | null;
  /** The cluster's version when it moved on from the one the changed draft began from; null otherwise. */
  readonly latest: NetworkPolicyObject | null;
  /** The resourceVersion the last Apply replaced, which a render made before the write can still bring. */
  readonly replaced: string | null;
  /** `edit` replaces a policy the cluster has; `create` creates one it does not have yet. */
  readonly mode: 'edit' | 'create';
  /** The policy's name: the cluster's in edit mode, the one the create sends in create mode. */
  readonly name: string;
  /** The create was made, so another one of the same name would only be refused. */
  readonly created: boolean;
}

export type SessionAction =
  | { readonly type: 'toggle'; readonly side: Side }
  | { readonly type: 'menu'; readonly menu: string | null }
  | { readonly type: 'form'; readonly form: RuleInput | null }
  | { readonly type: 'add'; readonly side: Side; readonly input: RuleInput }
  | { readonly type: 'remove'; readonly side: Side; readonly id: string }
  | { readonly type: 'review' }
  | { readonly type: 'back' }
  | { readonly type: 'discard' }
  | { readonly type: 'token-panel'; readonly open: boolean }
  | { readonly type: 'token'; readonly token: string }
  | { readonly type: 'copied'; readonly ok: boolean }
  | { readonly type: 'applied'; readonly policy: NetworkPolicyObject }
  | { readonly type: 'refused'; readonly message: string }
  /** The policy as the page rendered it from the cluster now. */
  | { readonly type: 'cluster'; readonly policy: NetworkPolicyObject }
  | { readonly type: 'restart' }
  /** The name typed in create mode's Name field. */
  | { readonly type: 'name'; readonly name: string }
  /** The create was made, of the name and spec that were sent (createBody), which the draft may have moved on from. */
  | { readonly type: 'created'; readonly name: string; readonly spec: NetworkPolicySpec };

const APPLIED = 'Applied. The cluster now has this version.';
const COPIED = "Copied. Paste it over the policy's file in git.";
/** A policy not created yet has no file in git to paste over. */
export const COPIED_NEW = 'Copied. Paste it into a file in git.';
const COPY_BLOCKED = 'The browser blocked the copy. Select the YAML below and copy it.';
const BOTH_OPEN = 'Both sides are open, so this policy blocks nothing. netatlas does not delete policies: remove it with kubectl or from git.';
/** A policy not created yet has nothing to delete: the person restricts a side first. */
const BOTH_OPEN_NEW = 'Both sides are open, so this policy would block nothing. Restrict a side before you create it.';
const NEEDS_HTTPS = 'Apply needs netatlas to be opened over HTTPS or through kubectl port-forward, so the token is not sent in plain text. Copy YAML still works.';
const CREATE_NEEDS_HTTPS = 'Create policy needs netatlas to be opened over HTTPS or through kubectl port-forward, so the token is not sent in plain text. Copy YAML still works.';
/**
 * Said when the request gets no answer netatlas wrote, such as a port-forward that broke: the request may have reached
 * the cluster before the connection dropped, so nobody can say it did not.
 */
const NO_ANSWER = "netatlas did not answer, so it cannot tell whether the change was applied. Reload to see the cluster's version.";
const NO_ANSWER_CREATE = 'netatlas did not answer, so it cannot tell whether the policy was created. Reload to see whether the cluster has it.';
const CHANGED_IN_CLUSTER = 'This policy changed in the cluster since you started. Your draft is based on the older version.';

const opened = (draft: Draft, mode: Session['mode'], name: string): Session => ({
  draft,
  phase: 'editing',
  menu: null,
  form: null,
  tokenOpen: false,
  token: '',
  message: null,
  latest: null,
  replaced: null,
  mode,
  name,
  created: false,
});

export function startSession(p: NetworkPolicyObject): Session {
  return opened(draftFromPolicy(p), 'edit', p.metadata.name);
}

/** The editor on a policy the cluster does not have yet, under the name it comes with; nothing is compared with it. */
export function startCreate(p: NetworkPolicyObject): Session {
  return opened(draftToCreate(p), 'create', p.metadata.name);
}

const namespaceOf = (s: Session) => baseOf(s.draft).metadata.namespace;

/** `Created deployment-client in traffic.`, said after the create. */
const createdText = (s: Session) => `Created ${s.name} in ${namespaceOf(s)}.`;

/** What the editor says when netatlas does not answer the write: an edit has a cluster's version to reload, a new policy may or may not be there. */
export const noAnswerText = (s: Session): string => (s.mode === 'create' ? NO_ANSWER_CREATE : NO_ANSWER);

const versionOf = (p: NetworkPolicyObject) => p.metadata.resourceVersion ?? '';

/**
 * A newer version from the cluster. A draft with no changes starts again from it and keeps what is
 * open; a changed draft keeps its edits and remembers the newer version, so the review shows what a
 * copy of the draft would undo there.
 */
function followCluster(s: Session, p: NetworkPolicyObject): Session {
  const latest = s.latest ?? baseOf(s.draft);
  // Kubernetes asks clients not to order resourceVersions, so the replaced one is known by equality only.
  if (versionOf(p) === versionOf(latest) || versionOf(p) === s.replaced) return s;
  if (versionOf(p) === versionOf(baseOf(s.draft))) return { ...s, latest: null };
  return reviewOf(s.draft).changed === 0 ? { ...s, draft: draftFromPolicy(p), latest: null } : { ...s, latest: p };
}

/** A change to the draft: the old message no longer describes it. */
const edited = (s: Session, draft: Draft): Session => ({ ...s, draft, message: null });

export function reduce(s: Session, a: SessionAction): Session {
  switch (a.type) {
    case 'toggle':
      return { ...edited(s, toggleSide(s.draft, a.side)), menu: null, form: null };
    case 'menu':
      return { ...s, menu: a.menu, form: null };
    case 'form':
      return { ...s, form: a.form };
    case 'add': {
      const draft = addRule(s.draft, a.side, a.input);
      // addRule gives the same draft back for a form that does not parse, which then stays open.
      return draft === s.draft ? s : { ...edited(s, draft), menu: null, form: null };
    }
    case 'remove':
      return edited(s, removeRow(s.draft, a.side, a.id));
    case 'review':
      return { ...s, phase: 'reviewing', menu: null, form: null, message: null };
    case 'back':
      return { ...s, phase: 'editing', tokenOpen: false, token: '', message: null };
    case 'discard':
    case 'restart':
      // A policy not created yet goes back to the one it was suggested as, its name included.
      return s.mode === 'create' ? startCreate(baseOf(s.draft)) : startSession(s.latest ?? baseOf(s.draft));
    case 'token-panel':
      return { ...s, tokenOpen: a.open, token: a.open ? s.token : '' };
    case 'token':
      return { ...s, token: a.token };
    case 'copied':
      return { ...s, message: a.ok ? { tone: 'ok', text: s.mode === 'create' ? COPIED_NEW : COPIED } : { tone: 'warn', text: COPY_BLOCKED, select: true } };
    case 'applied':
      return { ...startSession(a.policy), message: { tone: 'ok', text: APPLIED }, replaced: versionOf(baseOf(s.draft)) };
    case 'refused':
      return { ...s, token: '', message: { tone: 'warn', text: a.message } };
    case 'cluster':
      return followCluster(s, a.policy);
    case 'name':
      return { ...edited(s, renamed(s.draft, a.name)), name: a.name };
    case 'created': {
      // The Name field and the rows stay live while the request is on its way, so the cluster holds what was sent.
      const made: Session = { ...s, name: a.name, draft: asCreated(s.draft, a), created: true, tokenOpen: false, token: '' };
      return { ...made, message: { tone: 'ok', text: createdText(made) } };
    }
  }
}

/** What the editor says while the cluster holds a newer version than the one the changed draft began from. */
export const staleNote = (s: Session): string | null => (s.latest ? CHANGED_IN_CLUSTER : null);

/** The YAML text without the empty line after its last newline, as lines. */
const linesOf = (yaml: string) => yaml.replace(/\n$/, '').split('\n');

/** Under the YAML pane's title, for a policy the cluster does not have yet: a create adds every line, none "changed". */
const NEW_POLICY = 'New policy, not created';

/**
 * The draft's YAML (what Copy YAML copies), its lines, its line difference from the cluster's version, and the line
 * that says how far it is from it: `cluster` when the cluster moved on since the draft began, else what the cluster
 * holds of it. A policy not created yet has no version there, so every line of it is one the write adds.
 */
export function reviewOf(d: Draft, cluster?: NetworkPolicyObject): { yaml: string; lines: string[]; diff: DiffLine[]; changes: string; changed: number } {
  const yaml = toYaml(forDisplay(policyOf(d)));
  const lines = linesOf(yaml);
  const held = cluster ?? heldOf(d);
  const diff = diffLines(held ? linesOf(toYaml(forDisplay(held))) : [], lines);
  const changed = changedCount(diff);
  return { yaml, lines, diff, changes: held ? changesText(changed) : NEW_POLICY, changed };
}

/** Whose account the write uses: netatlas's own, or the person's token. */
export type WriteAs = 'netatlas' | 'token';

/** The account a write names. The token goes only with the person's own, so a token left in the panel stays in this tab. */
type Credential = { as: 'netatlas' } | { as: 'token'; token: string };
const credentialOf = (s: Session, as: WriteAs): Credential => (as === 'netatlas' ? { as } : { as, token: s.token });

/** The body of the Apply request. The resourceVersion is the one the draft began from, so Kubernetes refuses to overwrite a newer version. */
export function applyBody(s: Session, as: WriteAs): Credential & { resourceVersion: string; spec: NetworkPolicySpec } {
  return { ...credentialOf(s, as), resourceVersion: baseOf(s.draft).metadata.resourceVersion ?? '', spec: specOf(s.draft) };
}

/** The body of the create request (CreateRequest, src/server/apply.ts): the account, the name typed and the draft's spec. */
export function createBody(s: Session, as: WriteAs): Credential & { name: string; spec: NetworkPolicySpec } {
  return { ...credentialOf(s, as), name: s.name, spec: specOf(s.draft) };
}

/**
 * What the create review says before an account is picked: what is created and where, what it changes, what is sent,
 * and `tokenGoesTo`, the sentence naming where a token of the person's own goes (tokenDestination,
 * src/model/token-destination.ts), which the page makes from the cluster's login, since the editor does not know it.
 */
export function createLines(s: Session, cluster: string, tokenGoesTo: string): readonly string[] {
  const ns = namespaceOf(s);
  return [
    `Create NetworkPolicy ${s.name} in ${ns}`,
    `This creates a new policy. It changes no policy that exists. If a policy named ${s.name} is created in ${ns} before you apply, Kubernetes refuses this one and nothing changes.`,
    `netatlas sends it to the cluster ${cluster} in one request and keeps no copy of it. A token of your own is used for that request only and is not kept.`,
    tokenGoesTo,
  ];
}

/**
 * What the Name field says under the name: the rule the create route refuses a name by, or that netatlas holds a
 * policy of that name in the namespace (`existing`), whose words `open` the page links to that policy; null for a name
 * it may take. A policy of that name is a hint only: the cluster decides when the create is sent.
 */
export function nameHint(name: string, namespace: string, existing: readonly string[]): { text: string; open: string | null } | null {
  if (!isKubernetesName(name)) return { text: KUBERNETES_NAME_RULE, open: null };
  return existing.includes(name) ? { text: `A NetworkPolicy named ${name} exists in ${namespace}: choose another name, or open it.`, open: 'open it' } : null;
}

/** The editor page of the policy the create made, which the message after it links the whole of; null while the message says anything else. */
export function createdHref(s: Session, cluster: string): string | null {
  return s.created && s.message?.text === createdText(s) ? policyHref(cluster, { kind: 'NetworkPolicy', namespace: namespaceOf(s), name: s.name }) : null;
}

/**
 * Whether Copy YAML and Apply are offered, and why not, in the words of the button the page shows: Apply in edit mode,
 * Create policy in create mode. With both sides open the policy would block nothing, and netatlas never deletes one.
 * The write sends a token, so it needs a secure context: HTTPS, or localhost and 127.0.0.0/8, which browsers count as
 * secure (https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts), so a port-forward keeps it. A create
 * needs a name Kubernetes takes, as the create route checks it, and is made once: another of the same name would only
 * be refused, so from then on the note sends the person to the policy made.
 */
export function saveState(s: Session, reachable: boolean, secure: boolean): { copy: boolean; apply: boolean; banner: string | null; applyNote: string | null } {
  const saveable = canSave(s.draft).ok;
  const create = s.mode === 'create';
  const writable = !create || (isKubernetesName(s.name) && !s.created);
  const applyNote = s.created
    ? `Created ${s.name} in ${namespaceOf(s)}: open it to change it.`
    : !reachable
      ? create
        ? CANNOT_CREATE
        : CANNOT_APPLY
      : secure
        ? null
        : create
          ? CREATE_NEEDS_HTTPS
          : NEEDS_HTTPS;
  return { copy: saveable, apply: saveable && writable && reachable && secure, banner: saveable ? null : create ? BOTH_OPEN_NEW : BOTH_OPEN, applyNote };
}
