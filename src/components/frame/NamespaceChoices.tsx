import { ChoicePicker } from './ChoicePicker';
import { Check } from './FilterChecks';

export interface NamespaceChoicesProps {
  /** The namespaces the filter keeps (the `ns` parameters); null keeps every one. */
  readonly chosen: readonly string[] | null;
  /** The namespaces the dropdown offers. */
  readonly namespaces: readonly string[];
}

/**
 * The Namespaces dropdown of a filter bar, the same on every page that filters by namespace: a checkbox per namespace,
 * sent as a repeated `ns` parameter by the bar's form, and a summary that names the namespaces chosen.
 */
export function NamespaceChoices({ chosen: kept, namespaces }: NamespaceChoicesProps) {
  const chosen = kept ?? [];
  return (
    <ChoicePicker summary={chosen.length ? `Namespaces: ${chosen.join(', ')}` : 'Namespaces'} legend="Namespaces" legendHidden>
      {namespaces.map((n) => (
        <label key={n} className="picker-check">
          <Check type="checkbox" name="ns" value={n} checked={chosen.includes(n)} />
          <span className="mono">{n}</span>
        </label>
      ))}
    </ChoicePicker>
  );
}
