declare module "node:test" {
  export function test(
    name: string,
    fn: () => void | Promise<void>,
  ): void;
  export function describe(name: string, fn: () => void): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export default test;
}

declare module "node:assert/strict" {
  export function ok(value: unknown, message?: string): asserts value;
  export function equal<T>(actual: unknown, expected: T, message?: string): void;
  export function notEqual<T>(actual: unknown, expected: T, message?: string): void;
  export function deepEqual<T>(actual: unknown, expected: T, message?: string): void;
  export function match(str: string, regexp: RegExp, message?: string): void;
  export function rejects(fn: () => Promise<unknown>, message?: string): Promise<void>;
  const assert: {
    ok: typeof ok;
    equal: typeof equal;
    notEqual: typeof notEqual;
    deepEqual: typeof deepEqual;
    match: typeof match;
    rejects: typeof rejects;
  };
  export default assert;
}
