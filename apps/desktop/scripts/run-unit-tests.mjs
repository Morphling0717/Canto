#!/usr/bin/env node
/**
 * Zero-extra-dependency frontend unit test runner using Vite's built-in bundler
 * + Node's native `node --test` runner.
 *
 * Compiles every `src/__tests__/*.test.ts` file into an isolated temp directory
 * (stubbing `@tauri-apps/api/*` so desktop state machines run cleanly in headless Node)
 * and executes them with `node --test`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testsDir = path.join(desktopDir, "src", "__tests__");

if (!fs.existsSync(testsDir)) {
  console.error(`[unit-tests] Test directory not found: ${testsDir}`);
  process.exit(1);
}

const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith(".test.ts") || f.endsWith(".test.tsx"))
  .sort();

if (testFiles.length === 0) {
  console.error("[unit-tests] No *.test.ts files found.");
  process.exit(1);
}

const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "canto-unit-tests-"));

const tauriStubPlugin = {
  name: "canto-test-tauri-stub",
  enforce: "pre",
  resolveId(id) {
    if (id.startsWith("@tauri-apps/api/")) {
      return `\0${id}`;
    }
    return null;
  },
  load(id) {
    if (id === "\0@tauri-apps/api/core") {
      return "export async function invoke() { throw new Error('Tauri invoke stubbed in unit test'); }";
    }
    if (id === "\0@tauri-apps/api/event") {
      return "export async function listen() { return () => {}; } export async function emit() {}";
    }
    if (id.startsWith("\0@tauri-apps/api/")) {
      return "export default {};";
    }
    return null;
  },
};

try {
  const compiledFiles = [];
  for (const file of testFiles) {
    const entry = path.join(testsDir, file);
    const baseName = file.replace(/\.tsx?$/, "");
    await build({
      root: desktopDir,
      configFile: false,
      logLevel: "error",
      plugins: [tauriStubPlugin],
      ssr: {
        noExternal: true,
      },
      build: {
        ssr: entry,
        outDir: tmpOut,
        emptyOutDir: false,
        target: "node20",
        rollupOptions: {
          external: [/^node:/],
          output: {
            format: "esm",
            entryFileNames: `${baseName}.mjs`,
          },
        },
      },
    });
    compiledFiles.push(path.join(tmpOut, `${baseName}.mjs`));
  }

  const run = spawnSync(process.execPath, ["--test", ...compiledFiles], {
    stdio: "inherit",
    cwd: desktopDir,
  });
  process.exitCode = run.status ?? 1;
} finally {
  fs.rmSync(tmpOut, { recursive: true, force: true });
}
