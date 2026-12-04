'use client';

import { ChoicePicker } from '@/components/frame/ChoicePicker';
import { useReplaceParam } from '@/components/frame/useReplaceParam';

export interface NamespacePickerProps {
  readonly namespaces: readonly { readonly name: string; readonly shown: boolean }[];
}

/**
 * The namespaces a page of one cluster shows, as a list of checkboxes. Each choice is written to the
 * URL as `ns`, the names shown; none shown is an empty `ns`, which differs from no `ns` (the default).
 */
export function NamespacePicker({ namespaces }: NamespacePickerProps) {
  const replaceParam = useReplaceParam();
  const toggle = (name: string) => replaceParam('ns', namespaces.filter((n) => (n.name === name ? !n.shown : n.shown)).map((n) => n.name).join(','));
  const shownCount = namespaces.filter((n) => n.shown).length;
  return (
    <ChoicePicker summary={`Namespaces: ${shownCount} of ${namespaces.length}`} legend="Namespaces shown">
      {namespaces.map((n) => (
        <label key={n.name} className="picker-check">
          <input type="checkbox" checked={n.shown} onChange={() => toggle(n.name)} />
          <span className="mono">{n.name}</span>
        </label>
      ))}
    </ChoicePicker>
  );
}
