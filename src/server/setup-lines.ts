import { ANSWER_TOO_LARGE, type KubeAnswer } from './kube-request';

/** Each line the setup streams is one JSON object of at most this many characters. */
const LONGEST_LINE = 300;
/** A line that would be longer names a server by its host alone, cut at this many characters. */
const LONGEST_HOST = 100;

type Fields = Record<string, string | number>;

/** `text` with each https:// address named by its host alone, and every word cut at 100 characters: only a host is that long. */
function shortened(text: string): string {
  const named = text.replace(/https:\/\/\S+/gi, (address) => (URL.canParse(address) ? new URL(address).hostname : address));
  return named
    .split(' ')
    .map((word) => word.slice(0, LONGEST_HOST))
    .join(' ');
}

/**
 * `fields` as one JSON line of at most 300 characters. A longer line names its servers by their hosts; a text made to be
 * longer still is then cut from its end, the last field first, so no line can pass the limit.
 */
function fitted(fields: Fields): string {
  const whole = JSON.stringify(fields);
  if (whole.length <= LONGEST_LINE) return whole;
  // No line can hold more of one text than the whole line, so each is cut to that before the slow cut below.
  const short: Fields = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? shortened(value).slice(0, LONGEST_LINE) : value]));
  for (const key of Object.keys(short).reverse()) {
    let value = short[key];
    while (typeof value === 'string' && value !== '' && JSON.stringify(short).length > LONGEST_LINE) {
      value = value.slice(0, -1);
      short[key] = value;
    }
  }
  return JSON.stringify(short);
}

/**
 * The line of one setup step: `step` (`<action> <Kind> <name>[ in <namespace>]`) with the HTTP status, or with the
 * reason in its place when no status came back. It is built from the status and from reasons netatlas wrote, never from
 * an answer's body.
 */
export function stepLine(step: string, answer: KubeAnswer): string {
  switch (answer.type) {
    case 'ok':
    case 'status':
      return fitted({ step, status: answer.status });
    case 'too-large':
      return fitted({ step, reason: ANSWER_TOO_LARGE });
    case 'failed':
      return fitted({ step, reason: answer.reason });
  }
}

/** The setup's last line: `set up`, or `setup failed: ` and the reason. */
export function resultLine(r: { ok: true } | { failed: string }): string {
  return fitted({ result: 'ok' in r ? 'set up' : `setup failed: ${r.failed}` });
}

/** A line among the steps that tells the person something and stops nothing, such as an access release to upgrade. */
export function noteLine(note: string): string {
  return fitted({ note });
}
