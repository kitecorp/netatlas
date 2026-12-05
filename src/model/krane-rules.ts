// Krane's risk rules, read in its rule file's format and resolved as Krane's resolver resolves them, so that a rule
// file or a custom rules file written for Krane means the same to netatlas. netatlas runs no graph query: it evaluates
// the rules it can code (the risky-role data, the named templates and one query of Krane's), and lists the others as
// not evaluated, with the reason.
import { LineCounter, parseDocument } from 'yaml';
import type { AllowList } from './access-allow-list';
import { cutText } from './alerts';
import { isRecord, text } from './is-record';
import { RBAC_MOST } from './types';

export type Severity = 'danger' | 'warning' | 'info';

export type TemplateName =
  | 'risky-role'
  | 'privileged-psp-subjects'
  | 'unrestricted-cluster-wide-subjects'
  | 'unrestricted-ns-level-subjects'
  | 'rbac-managing-subjects'
  | 'undefined-role-subjects'
  | 'multiple-role-subjects'
  | 'multiple-subject-namespaces';

/** One entry of a match_rules list, as Krane's file writes it; absent lists are empty. */
export interface MatchRule {
  readonly apiGroups: readonly string[];
  readonly resources: readonly string[];
  readonly verbs: readonly string[];
  readonly nonResourceURLs: readonly string[];
}

/** The two templates that compare a count with the rule's threshold. */
export type CountingTemplate = 'multiple-role-subjects' | 'multiple-subject-namespaces';

export type RuleHow =
  | { readonly kind: 'risky-role'; readonly matchRules: readonly MatchRule[] }
  | { readonly kind: 'template'; readonly template: Exclude<TemplateName, 'risky-role' | 'privileged-psp-subjects' | CountingTemplate> }
  /** A counting rule cannot be evaluated without its threshold, so the threshold is part of how it is. */
  | { readonly kind: 'template'; readonly template: CountingTemplate; readonly threshold: number }
  /** Krane's one graph-query rule, which netatlas evaluates in its own code. */
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'not-evaluated'; readonly reason: 'psp' | 'query' };

export interface AccessRule {
  readonly id: string;
  /** group_title, trimmed. */
  readonly title: string;
  readonly severity: Severity;
  /** Each run of whitespace made one space, trimmed, as Krane's report writes it. */
  readonly info: string;
  /** Not disabled. */
  readonly on: boolean;
  /**
   * Who turned the rule off: the file that wrote its `disabled`, which is not always where the rule came from, since a
   * custom rule may change another field of a rule Krane's file turns off. null while it is on.
   */
  readonly offBy: 'krane' | 'custom' | null;
  readonly how: RuleHow;
  /** custom_params. */
  readonly params: Readonly<Record<string, readonly string[]>>;
  readonly from: 'krane' | 'custom' | 'krane-changed';
}

/** Krane's file or a custom rules file, read but not resolved: its rules and macros as written. */
export interface RuleFile {
  readonly rules: readonly Readonly<Record<string, unknown>>[];
  readonly macros: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/** The rules every page evaluates, and the allow list whose names they leave out. */
export interface AccessRuleSet {
  readonly rules: readonly AccessRule[];
  readonly allow: AllowList;
}

/** Why a rule file or an allow list is refused: a sentence the settings' reason holds after the value's name. */
export interface Refusal {
  readonly error: string;
}

/**
 * Thrown inside a reader and turned into a Refusal by `refusing`: a value read from the file, such as custom params
 * that hold a key named `error`, can then never pass for a refusal.
 */
class Refused {
  constructor(readonly error: string) {}
}

export function refuse(error: string): never {
  throw new Refused(error);
}

/** What `read` gives, or the refusal it threw. */
export function refusing<T>(read: () => T): T | Refusal {
  try {
    return read();
  } catch (err) {
    if (err instanceof Refused) return { error: err.error };
    throw err;
  }
}

/**
 * A YAML text as plain values. A refusal holds the parser's error code and where it found the error, never the
 * parser's message, which quotes the text around the error: in an allow list, a subject's name. Past its limit of
 * aliases the parser throws instead, with no code and no place, and the refusal says so.
 */
export function readYaml(source: string): unknown {
  const lineCounter = new LineCounter();
  const doc = parseDocument(source, { lineCounter, prettyErrors: false });
  const [first] = doc.errors;
  if (first !== undefined) {
    const { line, col } = lineCounter.linePos(first.pos[0]);
    return refuse(`is not YAML: ${first.code} at line ${line}, column ${col}`);
  }
  try {
    return doc.toJS() as unknown;
  } catch {
    return refuse('is not YAML: the parser stopped with no error code, which it does for too many aliases');
  }
}

/** A text of the file as a refusal quotes it: a rule's id or a key can be any text, so it is cut as a name is. */
export const quoted = (v: unknown): string => cutText(String(v), RBAC_MOST.text);

/** The value under `key` of a map read from YAML, never one its prototype gives, such as `constructor`. */
export const own = (v: Readonly<Record<string, unknown>>, key: string): unknown => (Object.hasOwn(v, key) ? v[key] : undefined);

/** Reads a rule file in Krane's format: a map with `rules`, a list of rules, and `macros`, a map of macros by name. */
export function parseRuleFile(source: string): RuleFile | Refusal {
  return refusing(() => {
    const value = readYaml(source);
    if (!isRecord(value)) return refuse("must be a map with rules, as Krane's rules.yaml is");
    // Krane's own file writes `macros:` with every entry commented out, which YAML reads as null.
    const rules = own(value, 'rules') ?? [];
    const macros = own(value, 'macros') ?? {};
    if (!Array.isArray(rules) || !rules.every(isRecord)) return refuse('rules must be a list of rules, each a map');
    if (!isRecord(macros) || !Object.values(macros).every(isRecord)) return refuse('macros must be a map of macros, each a map');
    return { rules, macros: macros as Record<string, Record<string, unknown>> };
  });
}

/** The keys of a rule in Krane's file: a key it does not have, such as `disable`, would leave a rule on without a word. */
const RULE_KEYS: ReadonlySet<string> = new Set([
  'id',
  'group_title',
  'severity',
  'info',
  'query',
  'writer',
  'disabled',
  'threshold',
  'macro',
  'template',
  'match_rules',
  'custom_params',
]);

const REQUIRED_TEXTS = ['group_title', 'severity', 'info'] as const;

const MACRO_KEYS = ['query', 'writer', 'template'] as const;

const SEVERITIES: ReadonlySet<string> = new Set<Severity>(['danger', 'warning', 'info']);

const TEMPLATES: ReadonlySet<string> = new Set<TemplateName>([
  'risky-role',
  'privileged-psp-subjects',
  'unrestricted-cluster-wide-subjects',
  'unrestricted-ns-level-subjects',
  'rbac-managing-subjects',
  'undefined-role-subjects',
  'multiple-role-subjects',
  'multiple-subject-namespaces',
]);

const isTemplate = (v: string): v is TemplateName => TEMPLATES.has(v);

const COUNTING_TEMPLATES: ReadonlySet<string> = new Set<CountingTemplate>(['multiple-role-subjects', 'multiple-subject-namespaces']);

const isCounting = (v: TemplateName): v is CountingTemplate => COUNTING_TEMPLATES.has(v);

const isNameList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

// netatlas evaluates this rule in its own code only while it is the query and the writer it coded, as Krane's file
// writes them at the commit netatlas carries: any other text is a query netatlas has not read.
const UNAUTHENTICATED_ID = 'unauthenticated-subject-access';
const UNAUTHENTICATED_QUERY = [
  'MATCH',
  "  (ro:Role {defined: 'true'})<-[:ASSIGN]-(s:Subject)",
  'WHERE',
  '  s.name IN {{unauthenticated_subject_names}}',
  '  AND NOT ro.name IN {{baseline_role_names}}',
  '  AND NOT ro.name IN {{whitelist_role_names}}',
  'RETURN',
  '  s.kind as subject_kind,',
  '  s.name as subject_name,',
  '  ro.kind as role_kind,',
  '  ro.name as role_name',
  'ORDER BY',
  '  subject_name,',
  '  role_kind,',
  '  role_name',
  '',
].join('\n');
const UNAUTHENTICATED_WRITER = '"#{result.subject_kind} #{name_of(result.subject_name)} is bound to #{result.role_kind} #{name_of(result.role_name)}"\n';

/**
 * Krane's `deep_merge!`: a map under the same key in both is merged, any other value of `over` replaces `base`'s. Built
 * with Object.fromEntries, so a key such as `__proto__` stays a key of the rule, which the check of its keys refuses.
 */
function deepMerge(base: Readonly<Record<string, unknown>>, over: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const keys = new Set([...Object.keys(base), ...Object.keys(over)]);
  return Object.fromEntries(
    [...keys].map((key) => {
      const under = own(base, key);
      if (!Object.hasOwn(over, key)) return [key, under];
      const value = over[key];
      return [key, isRecord(under) && isRecord(value) ? deepMerge(under, value) : value];
    }),
  );
}

interface Written {
  readonly rule: Readonly<Record<string, unknown>>;
  readonly from: AccessRule['from'];
  /** The file whose `disabled` the rule holds, if any wrote one: only that file can have turned it off. */
  readonly disabledBy: 'krane' | 'custom';
}

/**
 * Krane's merge of a custom rules file: a rule of an id already there changes that rule's fields one by one, a new id
 * is appended in the custom file's order, and macros merge by name.
 */
function merged(base: RuleFile, custom: RuleFile | null): { readonly rules: readonly Written[]; readonly macros: RuleFile['macros'] } {
  const rules: Written[] = base.rules.map((rule) => ({ rule, from: 'krane', disabledBy: 'krane' }));
  if (custom === null) return { rules, macros: base.macros };
  for (const rule of custom.rules) {
    const id = text(rule.id) ?? refuse('has a rule with no id');
    const at = rules.findIndex((w) => w.rule.id === id);
    const was = rules[at];
    if (was === undefined) rules.push({ rule, from: 'custom', disabledBy: 'custom' });
    else
      rules[at] = {
        rule: deepMerge(was.rule, rule),
        from: was.from === 'custom' ? 'custom' : 'krane-changed',
        disabledBy: Object.hasOwn(rule, 'disabled') ? 'custom' : was.disabledBy,
      };
  }
  // Every macro of both files is a map, as parseRuleFile reads them.
  return { rules, macros: deepMerge(base.macros, custom.macros) as RuleFile['macros'] };
}

/** The rule with what its macro gives: a macro replaces the query, writer and template it has; an unknown one changes nothing. */
function withMacro(rule: Readonly<Record<string, unknown>>, macros: RuleFile['macros']): Readonly<Record<string, unknown>> {
  const macro = own(macros, text(rule.macro) ?? '');
  if (!isRecord(macro)) return rule;
  return { ...rule, ...Object.fromEntries(MACRO_KEYS.filter((k) => Object.hasOwn(macro, k)).map((k) => [k, macro[k]])) };
}

/**
 * `id` is the rule's id as a refusal quotes it. An entry asks for each pair of its verbs and its resources or URLs, so
 * one with no verb, or with neither, asks for nothing, and every role, one with no rule too, would match the rule.
 */
function matchRulesOf(id: string, v: unknown): readonly MatchRule[] {
  if (!Array.isArray(v) || v.length === 0) return refuse(`rule ${id} uses the template risky-role and has no match_rules`);
  return v.map((entry: unknown) => {
    const list = (key: keyof MatchRule): readonly string[] => {
      const names = isRecord(entry) ? (own(entry, key) ?? []) : undefined;
      return isNameList(names) ? names : refuse(`rule ${id}: each of its match_rules must be a map of lists of names`);
    };
    const rule = { apiGroups: list('apiGroups'), resources: list('resources'), verbs: list('verbs'), nonResourceURLs: list('nonResourceURLs') };
    if (rule.verbs.length === 0 || (rule.resources.length === 0 && rule.nonResourceURLs.length === 0)) {
      return refuse(`rule ${id}: each of its match_rules must name verbs, and resources or nonResourceURLs`);
    }
    return rule;
  });
}

const isScalar = (v: unknown): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/**
 * A team may write a param of one value without brackets, which Krane's file shows: it is a list of that one value, as
 * text, `true` and `false` included. An empty one (null) is refused: it names nothing to compare.
 */
function paramsOf(id: string, v: unknown): AccessRule['params'] {
  if (v === undefined || v === null) return {};
  if (!isRecord(v)) return refuse(`rule ${id}: custom_params must be a map of names or lists of names`);
  return Object.fromEntries(
    Object.entries(v).map(([key, value]) => {
      const values = isScalar(value) ? [value] : value;
      if (!Array.isArray(values) || !values.every(isScalar)) return refuse(`rule ${id}: custom_params.${quoted(key)} must be a name or a list of names`);
      return [key, values.map(String)];
    }),
  );
}

/** How netatlas evaluates a rule its macro has been applied to: a query wins over a template, as Krane's file says. */
function howOf(ruleId: string, id: string, rule: Readonly<Record<string, unknown>>): RuleHow {
  const { query, writer } = rule;
  if (text(query) !== undefined) {
    const coded = ruleId === UNAUTHENTICATED_ID && query === UNAUTHENTICATED_QUERY && writer === UNAUTHENTICATED_WRITER;
    return coded ? { kind: 'unauthenticated' } : { kind: 'not-evaluated', reason: 'query' };
  }
  const template = text(rule.template) ?? '';
  if (!isTemplate(template)) return refuse(`rule ${id} names the template ${quoted(template)}, which Krane does not have`);
  if (template === 'privileged-psp-subjects') return { kind: 'not-evaluated', reason: 'psp' };
  if (template === 'risky-role') return { kind: 'risky-role', matchRules: matchRulesOf(id, rule.match_rules) };
  if (!isCounting(template)) return { kind: 'template', template };
  // These templates compare a count with the threshold: without one, a rule would read as matching nothing.
  if (typeof rule.threshold !== 'number') return refuse(`rule ${id} uses the template ${template} and has no threshold`);
  return { kind: 'template', template, threshold: rule.threshold };
}

/** One rule, resolved in Krane's order: its macro first, then the check of what it evaluates, then its fields. */
function resolved({ rule: written, from, disabledBy }: Written, macros: RuleFile['macros']): AccessRule {
  const ruleId = text(written.id) ?? refuse('has a rule with no id');
  const id = quoted(ruleId);
  const key = Object.keys(written).find((k) => !RULE_KEYS.has(k));
  if (key !== undefined) refuse(`rule ${id} has the key ${quoted(key)}, which a rule does not have`);
  const missing = REQUIRED_TEXTS.find((k) => text(written[k]) === undefined);
  if (missing !== undefined) refuse(`rule ${id} has no ${missing}`);
  const rule = withMacro(written, macros);
  const evaluates = (text(rule.query) !== undefined && text(rule.writer) !== undefined) || text(rule.template) !== undefined;
  if (!evaluates) refuse(`rule ${id} must have query and writer, or a template`);
  // Krane's file writes a severity as a Ruby symbol, `:danger`.
  const severity = String(rule.severity).replace(/^:/, '');
  if (!SEVERITIES.has(severity)) refuse(`rule ${id}: severity must be danger, warning or info`);
  const { threshold, disabled } = rule;
  if (threshold !== undefined && threshold !== null && typeof threshold !== 'number') refuse(`rule ${id}: threshold must be a number`);
  if (disabled !== undefined && disabled !== null && typeof disabled !== 'boolean') refuse(`rule ${id}: disabled must be true or false`);
  return {
    id: ruleId,
    title: String(rule.group_title).trim(),
    severity: severity as Severity,
    info: String(rule.info).replace(/\s+/g, ' ').trim(),
    on: disabled !== true,
    offBy: disabled === true ? disabledBy : null,
    how: howOf(ruleId, id, rule),
    params: paramsOf(id, rule.custom_params),
    from,
  };
}

/** Krane's file, with custom rules merged in as Krane merges them, then each rule resolved. */
export function resolveRules(base: RuleFile, custom: RuleFile | null): readonly AccessRule[] | Refusal {
  return refusing(() => {
    const file = merged(base, custom);
    return file.rules.map((written) => resolved(written, file.macros));
  });
}
