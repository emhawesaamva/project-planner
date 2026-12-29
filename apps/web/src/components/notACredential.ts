/**
 * P7 (OWN-D78): what every text field of the app that is not a sign-in field carries, so that a password manager draws no icon over its text and
 * offers nothing: 1Password, LastPass, Bitwarden and Dashlane, each by its own attribute, and the browser's own autofill.
 * Never on the sign-in form (`shell/SignInForm.tsx`): password managers must keep working there.
 */
export const NOT_A_CREDENTIAL = {
  autoComplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const;
