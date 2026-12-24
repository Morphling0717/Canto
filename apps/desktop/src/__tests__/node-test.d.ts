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

declare module "node:fs" {
  export interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export function readdirSync(
    path: string,
    options: { withFileTypes: true },
  ): Dirent[];
  export function readFileSync(path: string, encoding: "utf8"): string;
  const fs: {
    readdirSync: typeof readdirSync;
    readFileSync: typeof readFileSync;
  };
  export default fs;
}

declare module "node:path" {
  export function resolve(...paths: string[]): string;
  export function join(...paths: string[]): string;
  export function relative(from: string, to: string): string;
  const path: {
    resolve: typeof resolve;
    join: typeof join;
    relative: typeof relative;
  };
  export default path;
}

declare module "node:process" {
  export function cwd(): string;
  const proc: { cwd: typeof cwd };
  export default proc;
}
