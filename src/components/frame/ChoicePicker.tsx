import type { ReactNode } from 'react';

export interface ChoicePickerProps {
  /**
   * What the closed control shows, such as `Lines: 3 of 4`; its words start the summary, so they are its name. A long
   * one is cut where the bar is narrower than it, so it is also the summary's title, where the whole of it stays.
   */
  readonly summary: string;
  /** The name of the group of inputs. */
  readonly legend: string;
  /**
   * Whether the name is for assistive technology only, where the summary already says it to the eye (the findings'
   * filters); otherwise it heads the open list, as `Namespaces shown` and `Lines` do.
   */
  readonly legendHidden?: boolean;
  /** The inputs, each in its `picker-check` label. */
  readonly children: ReactNode;
}

/**
 * A dropdown of inputs, as LinkPicker is one of links: a disclosure drawn as a picker (`details.picker`, which a press
 * outside it and Escape close, open-parts.ts) holding a named group of checkboxes or radios. It opens without scripts.
 * Each user keeps its own inputs, since some are controlled by the page and some are sent by a form.
 */
export function ChoicePicker({ summary, legend, legendHidden = false, children }: ChoicePickerProps) {
  return (
    <details className="picker picker-plain">
      <summary title={summary}>
        {/* Its own box, so the words can be cut with an ellipsis while the chevron stays whole beside them. */}
        <span className="picker-summary">{summary}</span>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" />
        </svg>
      </summary>
      <fieldset className="picker-menu">
        <legend className={legendHidden ? 'visually-hidden' : 'eyebrow'}>{legend}</legend>
        {children}
      </fieldset>
    </details>
  );
}
