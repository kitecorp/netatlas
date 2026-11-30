/**
 * Puts the YAML on the clipboard and says whether it got there. Older browsers and pages without a secure context
 * have no clipboard, and a browser may refuse the write; either way the page then shows the YAML to select.
 */
export function copyYaml(yaml: string, done: (ok: boolean) => void): void {
  if (!navigator.clipboard?.writeText) return done(false);
  navigator.clipboard.writeText(yaml).then(
    () => done(true),
    () => done(false),
  );
}
