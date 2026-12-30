/** The line of `cutLine` in a form, above its buttons; nothing when there is nothing to say. */
export const CutLine = ({ text, testId }: { text: string | null; testId: string }) => (text === null ? null : <p role="status" className="entry-line" data-testid={testId}>{text}</p>);
