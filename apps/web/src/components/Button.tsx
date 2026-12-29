import type { ComponentPropsWithRef } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'className'> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  testId?: string;
}

/** UI 2.5 Button. A disabled button keeps its `title`, so the reason stays available; icon-only buttons must pass `aria-label`. */
export function Button({ variant = 'secondary', size = 'md', testId, type = 'button', ...rest }: ButtonProps) {
  return <button {...rest} type={type} data-testid={testId} className={`btn btn-${variant}${size === 'sm' ? ' btn-sm' : ''}`} />;
}
