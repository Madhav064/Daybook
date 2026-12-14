import type { KeyboardEvent } from 'react';

/** Lets a `role="button"` element be pressed with Enter or Space, like a real button. */
export const onActivate = (press: () => void) => (e: KeyboardEvent) => {
  // Leave keys pressed on a control inside it (a task's checkbox) to that control.
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  press();
};
