import { Figures } from '@/components/frame/Figures';
import type { Grade } from '@/model/access-evaluate';
import { AUTHORIZER_LINE, CREDIT, type Overview } from '@/model/access-page';

/** A grade's pill. `cannot tell` holds a space, so each grade names its look rather than making a class of its words. */
const GRADE_LOOK: Readonly<Record<Grade, string>> = {
  danger: 'grade grade-danger',
  warning: 'grade grade-warning',
  info: 'grade',
  passed: 'grade grade-passed',
  'cannot tell': 'grade',
};

export const gradeLook = (grade: Grade): string => GRADE_LOOK[grade];

/**
 * The pill of a grade given as words, as the Rules tab's rows give it: a grade's own look, and the plain pill for words
 * that are more than a grade (`passed, 2 hidden by the allow list`).
 */
export const gradeWordsLook = (words: string): string => (Object.hasOwn(GRADE_LOOK, words) ? GRADE_LOOK[words as Grade] : 'grade');

/** Krane's name and licence with a link to its repository: the rules are another project's work. */
export function AccessCredit() {
  return (
    <p className="muted">
      <a href={CREDIT.href}>{CREDIT.text}</a>
    </p>
  );
}

/**
 * The Overview: how many rules each grade holds, what the counts do not say, the subjects the most danger rules name,
 * and where the rules come from. A subject's name is written by whoever made the binding, so it is a text child.
 */
export function AccessOverview({ overview }: { overview: Overview }) {
  return (
    <>
      <Figures figures={overview.cards.map((c) => ({ label: c.grade, labelClass: gradeLook(c.grade), value: String(c.count), notes: [{ text: 'rules' }] }))} />
      <p className="muted findings-lead">{AUTHORIZER_LINE}</p>
      {overview.lines.map((line) => (
        <p key={line} className="muted findings-lead">
          {line}
        </p>
      ))}
      <section className="section" aria-labelledby="access-most">
        <h2 id="access-most" className="section-title">
          Subjects with the most danger rules
        </h2>
        {overview.mostEmpty === null ? (
          <ul className="panel-lines">
            {overview.most.map((m) => (
              <li key={`${m.kind} ${m.name}`}>
                <span className="access-name">
                  <span className="tree-kind">{m.kind}</span> <span className="mono">{m.name}</span>
                </span>
                <span>{m.count}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">{overview.mostEmpty}</p>
        )}
      </section>
      <AccessCredit />
    </>
  );
}
