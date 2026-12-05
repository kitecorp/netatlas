'use client';

import { useRouter } from 'next/navigation';
import type { FormEvent, ReactNode } from 'react';

export interface InPlaceFormProps {
  /** The tab's own address, which the form is sent to. */
  readonly action: string;
  /** The id of the part of the page that shows the answer, where a page loaded without scripts opens. */
  readonly answer: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * A GET form whose answer is drawn in place. Without scripts it is a plain form: the browser loads the address with the
 * fragment of the answer, so the page opens there. With scripts the router draws the same address without a load, so
 * the focus stays on the control that was used, the page keeps its scroll, and a status region that was on the page
 * before announces the change. Next.js's own form leaves out the button pressed, and here the button pressed is often
 * the whole of what a press says (a line of the Tree, a step of Reach), so the fields are read with it.
 */
export function InPlaceForm({ action, answer, className, children }: InPlaceFormProps) {
  const router = useRouter();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget, submitter)) if (typeof value === 'string') params.append(name, value);
    const query = params.toString();
    // No fragment: a jump to the answer would scroll the page and take the focus from the control.
    router.push(query ? `${action}?${query}` : action, { scroll: false });
  };
  return (
    <form action={`${action}#${answer}`} method="get" className={className} onSubmit={onSubmit}>
      {children}
    </form>
  );
}
