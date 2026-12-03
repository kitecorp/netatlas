/**
 * Whether the editor offers Apply and Create with netatlas's own account: only where the server would take them, in
 * mode writer and to a person who may change things with that account (SignedIn.writes). Anyone else gets the token
 * button alone, as mode viewer shows it. `installMode` is settings.json's mode, written out here because the model does
 * not import the server.
 */
export function offersNetatlasAccount(installMode: 'writer' | 'viewer', writes: boolean): boolean {
  return installMode === 'writer' && writes;
}
