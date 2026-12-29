// SEC-300 (OWN-D160): every argument of a `pp` command is parsed by a schema before it is used. A failure is one line that names
// the option and never repeats what was typed: it could be a key or a connection string.
import { z } from 'zod';

const wholeNumber = (option: string) => z.string().regex(/^\d{1,12}$/, `--${option} must be a whole number`).transform(Number);
const file = (option: string) => z.string().min(1, `--${option} needs a file name`).refine((value) => !value.includes('\0'), `--${option} is not a file name`);

export const VerifyArguments = z.strictObject({
  uri: z.string().regex(/^mongodb(?:\+srv)?:\/\//, '--uri must be a mongodb:// URI').optional(),
  manifest: file('manifest').optional(),
  export: file('export').optional(),
  'live-counts': file('live-counts').optional(),
  'restore-exit': wholeNumber('restore-exit').optional(),
  'restore-failed': wholeNumber('restore-failed').optional(),
  'started-at': wholeNumber('started-at').optional(),
});
export type VerifyValues = z.infer<typeof VerifyArguments>;

export const NoArguments = z.strictObject({ check: z.undefined().optional(), drop: z.undefined().optional() });
export const ScratchArguments = z
  .strictObject({ check: z.literal(true).optional(), drop: z.literal(true).optional() })
  .refine((values) => values.check !== values.drop, 'give exactly one of --check and --drop')
  .transform((values): 'check' | 'drop' => (values.check ? 'check' : 'drop'));

const ONE_SOURCE = 'import-json takes one file name, or - for standard input, and nothing else';
export const ImportArguments = z
  .array(z.string())
  .length(1, ONE_SOURCE)
  .transform((values) => values[0] as string)
  .pipe(
    z
      .string()
      .refine((source) => source !== '' && !source.includes('\0') && (source === '-' || !source.startsWith('-')), { error: ONE_SOURCE, abort: true })
      .refine((source) => !/^mongodb(\+srv)?:|^AGE-SECRET-KEY-/i.test(source), 'a connection string or a key is never taken as an argument'),
  );

/** The parsed arguments, or an error with the first fault. */
export function parseArguments<T extends z.ZodType>(schema: T, values: unknown): z.output<T> {
  const verdict = schema.safeParse(values);
  if (!verdict.success) throw new Error(verdict.error.issues[0]?.message ?? 'the arguments are not valid');
  return verdict.data;
}
