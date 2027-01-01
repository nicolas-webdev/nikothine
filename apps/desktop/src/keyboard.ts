/** WebKit can end composition before delivering the key that accepted the
 * candidate. The legacy key code still identifies that event as IME input. */
export function composing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}
