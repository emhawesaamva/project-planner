// SEC-430 (OWN-D167): the stack in a log line holds frames and nothing of the error's own message, whatever the message looks like.
import { describe, expect, it } from 'vitest';
import { describeError } from '../../src/http/security-log.ts';

describe('describeError, the stack', () => {
  it('OWN-D167-AC-11 [unit] SEC-430: a line of the message that begins with "at", or is written exactly like a frame, is not logged; the true frames are', () => {
    const secret = 'stored-value';
    for (const message of [
      `refused\nat ${secret}`,
      `refused\n    at ${secret} (/srv/app/file.ts:1:2)`,
      `refused\n    at ${secret} (file:///srv/app/file.ts:1:2)\n    at async ${secret} (node:internal/x:1:2)`,
      `at ${secret} (/srv/app/file.ts:1:2)`,
      `\n    at ${secret} (/srv/app/file.ts:1:2)\n`,
    ]) {
      const described = describeError(new TypeError(message));
      expect(JSON.stringify(described.stack), message).not.toContain(secret);
      expect(described.stack.length, message).toBeGreaterThan(0);
      expect(described.stack[0], message).toMatch(/^at .*security-log-frames\.test\.ts:\d+:\d+\)?$/);
      expect(described.stack.length).toBeLessThanOrEqual(12);
    }
    // the message was changed after the error was made: where it ends in the stack is not known, so no line is trusted
    const changed = new Error(`first second\n    at ${secret} (/srv/app/file.ts:1:2)`);
    expect(changed.stack).toContain(secret); // read once, so it is fixed
    for (const message of ['third', 'second', 'first', 'Error', '']) {
      changed.message = message;
      expect(describeError(changed).stack, message).toEqual([]);
    }
    // no message, no stack, and the forms a frame has
    expect(describeError(new Error()).stack[0]).toContain('security-log-frames.test.ts');
    const made = new Error('made');
    made.stack = undefined as unknown as string;
    expect(describeError(made).stack).toEqual([]);
    const frames = ['at Module.load (node:internal/modules/loader:12:3)', 'at async Promise.all (index 0)', 'at new Promise (<anonymous>)', 'at async file:///srv/app/a%20b.ts:4:5', 'at Object.<anonymous> (/srv/app/node_modules/.pnpm/x@1.0.0/y.js:4:5)', 'at Server.handle [as emit] (node:events:1:2)', 'at #private (/srv/app/c.ts:1:1)'];
    made.stack = `Error: made\n${frames.map((frame) => `    ${frame}`).join('\n')}\n    at ${secret} was here\n  code: '${secret}'`;
    expect(describeError(made).stack).toEqual(frames);
  });
});
