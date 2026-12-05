'use client';

import { useEffect, useId, useRef } from 'react';
import { InPlaceForm } from './InPlaceForm';

export interface ReachFormProps {
  /** The Reach tab's own address. */
  readonly action: string;
  /** The id of the drawing, where a page loaded without scripts opens. */
  readonly answer: string;
  readonly options: readonly { readonly value: string; readonly text: string }[];
  /** The start the address names, as written there; empty with nothing chosen. */
  readonly from: string;
  readonly steps: 1 | 2 | 3;
}

const STEPS = [1, 2, 3] as const;

/**
 * Reach's form, sent to the tab's own address. A step is said by the button pressed. Without scripts, Show sends the
 * start chosen with the steps shown, and a step's button sends the start with its steps. With scripts, a choice sends
 * the form at once, as the pressed step's button would, so the steps stay, and the drawing changes in place: the select
 * keeps the focus, so the arrow keys go on to the next choice. The select is named by its own label alone: a label
 * around it would add the options' words to its name.
 */
export function ReachForm({ action, answer, options, from, steps }: ReachFormProps) {
  const id = useId();
  const pressed = useRef<HTMLButtonElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  // The select stays uncontrolled, so the page works without scripts, and follows an address reached another way (Back).
  useEffect(() => {
    const s = select.current;
    if (s === null) return;
    s.value = from;
    // A start that is not among the choices reads as nothing chosen, as the select's first draw shows it.
    if (s.selectedIndex < 0) s.value = '';
  }, [from]);
  return (
    <InPlaceForm action={action} answer={answer} className="reach-form">
      <span className="search reach-choose">
        <label htmlFor={id}>Choose a namespace, subject or role</label>
        <select
          ref={select}
          id={id}
          name="from"
          className="reach-select"
          defaultValue={from}
          onChange={(e) => e.currentTarget.form?.requestSubmit(pressed.current)}
        >
          <option value="">nothing chosen</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.text}
            </option>
          ))}
        </select>
      </span>
      <noscript>
        <button type="submit" className="button" name="steps" value={steps}>
          Show
        </button>
      </noscript>
      <div className="view-switch" role="group" aria-label="Steps">
        {STEPS.map((n) => (
          <button key={n} ref={n === steps ? pressed : undefined} type="submit" name="steps" value={n} className="view-button" aria-pressed={n === steps}>
            {n}
          </button>
        ))}
      </div>
    </InPlaceForm>
  );
}
