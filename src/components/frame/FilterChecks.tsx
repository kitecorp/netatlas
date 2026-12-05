'use client';

import { useEffect, useRef, type ChangeEvent } from 'react';

/**
 * A radio or checkbox that starts as the URL chose, and follows a page drawn from another URL (a link, the back
 * button) without being made again: a new input would take the keyboard focus away from the one just used. It
 * stays uncontrolled, so the page works without scripts.
 */
export function Check({ type, name, value, checked }: { type: 'radio' | 'checkbox'; name: string; value: string; checked: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.checked = checked;
  }, [checked]);
  return <input ref={ref} type={type} name={name} value={value} defaultChecked={checked} />;
}

/** One radio of a dropdown. */
export function Choice({ name, value, label, chosen }: { name: string; value: string; label: string; chosen: boolean }) {
  return (
    <label className="picker-check">
      <Check type="radio" name={name} value={value} checked={chosen} />
      {label}
    </label>
  );
}

/** The choices of a dropdown, `any` first, sent as an empty value so the filter takes its default. */
export const withAny = (values: readonly string[]): readonly { readonly value: string; readonly label: string }[] => [{ value: '', label: 'any' }, ...values.map((v) => ({ value: v, label: v }))];

/** A filter bar's form sends itself on each choice; typing in its search sends nothing until Enter. */
export function sendOnChoice(e: ChangeEvent<HTMLFormElement>): void {
  if (e.target instanceof HTMLInputElement && e.target.type !== 'search') e.currentTarget.requestSubmit();
}
