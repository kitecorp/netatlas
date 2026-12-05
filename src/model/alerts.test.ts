import { describe, expect, it } from 'vitest';
import { type AlertFields, cutText, type LineRead, processText, readAlertLine } from './alerts';
import { CAPABILITY_ALERT, CP_ALERT, SA_TOKEN_ALERT } from './fixtures/alerts';
import { LINE } from './fixtures/node-agent-lines';

/** The recorded line with one change made to its parsed fields, written back as one JSON line. */
function edited(line: string, change: (fields: any) => void): string {
  const fields = JSON.parse(line);
  change(fields);
  return JSON.stringify(fields);
}

const alert = (fields: AlertFields): LineRead => ({ kind: 'alert', alert: fields });

// The node agent writes its own lines, in JSON and at times in text, beside its alerts. Only an object with both a rule
// and the pod it was raised for is an alert; every other line is passed over and counted nowhere.
describe('a line that is not an alert is skipped', () => {
  it.each<[string, string]>([
    ["the node agent's own JSON line", LINE.zap],
    ["the node agent's text line", LINE.text],
    ['a JSON array', '[1,2]'],
    ['JSON null', 'null'],
    ['text that is not JSON', 'not json {'],
    ['an empty line', ''],
    ['a line about a watched file, which names no rule', '{"level":"info","msg":"FIM event","path":"/etc/passwd"}'],
    ['an object with a rule but no pod', '{"RuleID":"R0001","msg":"Unexpected process launched"}'],
  ])('%s', (_case, line) => {
    expect(readAlertLine(line)).toStrictEqual({ kind: 'skipped' });
  });
});

describe('a recorded alert is read with its rule, time, pod, workload, message and process', () => {
  it('an unexpected process, with the path and the arguments of the process', () => {
    expect(readAlertLine(LINE.r0001)).toStrictEqual(alert(CP_ALERT));
  });

  it('an unexpected domain, whose process names a path and no command line', () => {
    expect(readAlertLine(LINE.r0005)).toStrictEqual(
      alert({
        ruleId: 'R0005',
        ruleName: 'DNS Anomalies in container',
        severity: 1,
        at: '2026-11-29T11:42:50.645Z',
        namespace: 'rt',
        pod: 'shell-5d8858fd7d-rk7qd',
        container: 'app',
        workload: { namespace: 'rt', kind: 'Deployment', name: 'shell' },
        message: 'Unexpected domain communication: outside-http.example. from: app',
        process: '/bin/wget',
      }),
    );
  });

  it('an unexpected system call, whose process names neither a path nor a command line', () => {
    expect(readAlertLine(LINE.r0003)).toStrictEqual(
      alert({
        ruleId: 'R0003',
        ruleName: 'Syscalls Anomalies in container',
        severity: 1,
        at: '2026-11-29T11:42:21.966Z',
        namespace: 'traffic',
        pod: 'client-7bd77d9764-cnq5s',
        container: 'outside-tcp',
        workload: { namespace: 'traffic', kind: 'Deployment', name: 'client' },
        message: 'Unexpected system call detected: mprotect with PID 0',
        process: null,
      }),
    );
  });

  // The message names the path of the mounted token file, read from the line itself so the long path is written once.
  it('an access to the service account token, of severity 5', () => {
    expect(readAlertLine(LINE.r0006)).toStrictEqual(alert(SA_TOKEN_ALERT));
  });

  it('an unexpected capability', () => {
    expect(readAlertLine(LINE.r0004)).toStrictEqual(alert(CAPABILITY_ALERT));
  });

  // Not recorded: a malware alert carries the same fields as a rule's, with its own rule ID and name.
  it('a malware alert is read as any other', () => {
    const line = edited(LINE.r0001, (fields) => {
      fields.RuleID = 'R3000';
      fields.msg = 'Malware detected';
    });

    expect(readAlertLine(line)).toStrictEqual(alert({ ...CP_ALERT, ruleId: 'R3000', ruleName: 'Malware detected' }));
  });
});

// An alert line netatlas cannot read is counted with the first field it lacks, so a change of the node agent's format
// shows on the page instead of hiding its alerts.
describe('an alert line with a field missing or of another type is unread, with that field', () => {
  it.each<[string, (fields: any) => void, string]>([
    ['the namespace of the pod missing', (f) => delete f.RuntimeK8sDetails.namespace, 'RuntimeK8sDetails.namespace'],
    ["the alert's name missing", (f) => delete f.msg, 'msg'],
    ['the severity written as text', (f) => (f.BaseRuntimeMetadata.severity = '8'), 'BaseRuntimeMetadata.severity'],
    ['the severity not a whole number', (f) => (f.BaseRuntimeMetadata.severity = 2.5), 'BaseRuntimeMetadata.severity'],
    ['the rule ID a number', (f) => (f.RuleID = 1), 'RuleID'],
    ['the pod details a string', (f) => (f.RuntimeK8sDetails = 'x'), 'RuntimeK8sDetails'],
    ['the time not a time', (f) => (f.BaseRuntimeMetadata.timestamp = 'yesterday'), 'BaseRuntimeMetadata.timestamp'],
    ['the metadata missing', (f) => delete f.BaseRuntimeMetadata, 'BaseRuntimeMetadata'],
  ])('%s', (_case, change, field) => {
    expect(readAlertLine(edited(LINE.r0001, change))).toStrictEqual({ kind: 'unread', field });
  });
});

describe("the alert's workload", () => {
  it('is none when the line names no kind of workload', () => {
    const line = edited(LINE.r0001, (fields) => delete fields.RuntimeK8sDetails.workloadKind);

    expect(readAlertLine(line)).toStrictEqual(alert({ ...CP_ALERT, workload: null }));
  });

  it("is in the pod's namespace when the line names no namespace of the workload", () => {
    const line = edited(LINE.r0001, (fields) => delete fields.RuntimeK8sDetails.workloadNamespace);

    expect(readAlertLine(line)).toStrictEqual(alert({ ...CP_ALERT, workload: { namespace: 'rt', kind: 'Deployment', name: 'shell' } }));
  });
});

it('cuts a message longer than 300 characters to 299 and an ellipsis', () => {
  const line = edited(LINE.r0001, (fields) => (fields.message = 'a'.repeat(400)));

  expect(readAlertLine(line)).toStrictEqual(alert({ ...CP_ALERT, message: `${'a'.repeat(299)}…` }));
});

describe('the process of an alert', () => {
  it.each<[string, unknown, string | null]>([
    ['a path and a command line of one word is the path alone', { path: '/bin/sh', cmdline: 'sh' }, '/bin/sh'],
    ['a command line alone is the command line', { cmdline: 'sh -c id' }, 'sh -c id'],
    ['an empty path and an empty command line is none', { path: '', cmdline: '' }, null],
    ['a process with neither a path nor a command line is none', { comm: 'app' }, null],
    ['no process is none', null, null],
    ['a path that is not text is none', { path: 7 }, null],
  ])('%s', (_case, tree, expected) => {
    expect(processText(tree)).toBe(expected);
  });
});

describe('cutting a text', () => {
  it('keeps a short text as it is', () => {
    expect(cutText('abc')).toBe('abc');
  });

  it('keeps a text of exactly 300 characters as it is', () => {
    const text = 'b'.repeat(300);

    expect(cutText(text)).toBe(text);
  });

  it('cuts a text of 301 characters to its first 299 and an ellipsis', () => {
    expect(cutText('c'.repeat(301))).toBe(`${'c'.repeat(299)}\u2026`);
  });

  // A character above U+FFFF takes two UTF-16 units. Cut between them, the text would end in half a character.
  it('cuts before a character whose two halves are the 299th and 300th units', () => {
    const cut = cutText(`${'a'.repeat(298)}\u{1F600}${'b'.repeat(10)}`);

    expect([cut, cut.length, cut.at(-1), cut.at(-2)]).toStrictEqual([`${'a'.repeat(298)}\u2026`, 299, '\u2026', 'a']);
  });

  // A name in Kubernetes is at most 253 characters, so a role's or a subject's name is cut there and not at 300.
  it.each<[string, string, string]>([
    ['keeps a text of exactly the most characters given as it is', 'd'.repeat(253), 'd'.repeat(253)],
    ['cuts a text of one more than the most given to one less and an ellipsis', 'd'.repeat(254), `${'d'.repeat(252)}\u2026`],
  ])('%s', (_name, text, expected) => {
    expect(cutText(text, 253)).toBe(expected);
  });
});

// A character that turns the direction of the text around would make a cell read as another command than the one that
// ran, so each is shown as U+FFFD. Those of Unicode's bidirectional algorithm: the Arabic letter mark, the left-to-right
// and right-to-left marks, the embeddings, overrides and their end, and the isolates and their end.
describe('a character that changes the direction of the text is shown as U+FFFD', () => {
  it.each<[string, string]>([
    ['U+061C', '\u061c'],
    ['U+200E', '\u200e'],
    ['U+200F', '\u200f'],
    ['U+202A', '\u202a'],
    ['U+202B', '\u202b'],
    ['U+202C', '\u202c'],
    ['U+202D', '\u202d'],
    ['U+202E', '\u202e'],
    ['U+2066', '\u2066'],
    ['U+2067', '\u2067'],
    ['U+2068', '\u2068'],
    ['U+2069', '\u2069'],
  ])('%s, in the message and in the arguments of the process', (_name, mark) => {
    const line = edited(LINE.r0001, (fields) => {
      fields.message = `Unexpected process launched: cp ${mark}with PID 32303`;
      fields.RuntimeProcessDetails.processTree.cmdline = `cp /bin/busybox ${mark}/dev/shm/echo`;
    });

    expect(readAlertLine(line)).toStrictEqual(
      alert({ ...CP_ALERT, message: 'Unexpected process launched: cp \ufffdwith PID 32303', process: '/bin/cp /bin/busybox \ufffd/dev/shm/echo' }),
    );
  });

  it("in the alert's name, its pod, its container and its workload", () => {
    const line = edited(LINE.r0001, (fields) => {
      fields.msg = 'Unexpected process \u202elaunched';
      fields.RuntimeK8sDetails.podName = '\u202bshell-5d8858fd7d-rk7qd';
      fields.RuntimeK8sDetails.containerName = 'app\u2066';
      fields.RuntimeK8sDetails.workloadName = 'shell\u200f';
    });

    expect(readAlertLine(line)).toStrictEqual(
      alert({
        ...CP_ALERT,
        ruleName: 'Unexpected process \ufffdlaunched',
        pod: '\ufffdshell-5d8858fd7d-rk7qd',
        container: 'app\ufffd',
        workload: { namespace: 'rt', kind: 'Deployment', name: 'shell\ufffd' },
      }),
    );
  });

  // The mark takes the place of the character before the text is cut, so the cut text is still 299 characters and `…`.
  it('in a message longer than 300 characters, before it is cut', () => {
    const line = edited(LINE.r0001, (fields) => (fields.message = `aaaaa\u202e${'b'.repeat(400)}`));

    expect(readAlertLine(line)).toStrictEqual(alert({ ...CP_ALERT, message: `aaaaa\ufffd${'b'.repeat(293)}\u2026` }));
  });

  // Other characters with no width stay: the joiner holds an emoji of several characters together.
  it('keeps the zero width joiner', () => {
    const line = edited(LINE.r0001, (fields) => (fields.message = 'ok \u{1F469}\u200d\u{1F4BB}'));

    expect(readAlertLine(line)).toStrictEqual(alert({ ...CP_ALERT, message: 'ok \u{1F469}\u200d\u{1F4BB}' }));
  });
});
