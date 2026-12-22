#!/usr/bin/env node
/**
 * Shared Version Parity Gate (used by both CI and Release workflows).
 *
 * Ensures exact SemVer consistency across:
 * 1. Root `Cargo.toml` (`[workspace.package] version`)
 * 2. `apps/desktop/package.json` (`version`)
 * 3. `apps/desktop/src-tauri/tauri.conf.json` (`version`)
 * 4. Optional `--tag vX.Y.Z` (or `GITHUB_REF_NAME` when running on a `v*` tag push)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function parseArgTag(argv) {
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--tag" && argv[i + 1]) {
      return argv[i + 1].trim();
    }
    if (argv[i].startsWith("--tag=")) {
      return argv[i].slice("--tag=".length).trim();
    }
  }
  const ref = (process.env.GITHUB_REF || "").trim();
  if (ref.startsWith("refs/tags/v")) {
    return ref.slice("refs/tags/".length);
  }
  return null;
}

const cargoToml = fs.readFileSync(path.join(repoRoot, "Cargo.toml"), "utf8");
const workspaceSectionMatch = cargoToml.match(/\[workspace\.package\][\s\S]*?(?=\n\[|$)/);
const cargoVerMatch = workspaceSectionMatch?.[0].match(/^\s*version\s*=\s*"([^"]+)"/m);
const cargoVersion = cargoVerMatch?.[1]?.trim() ?? null;

const pkgJson = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "apps/desktop/package.json"), "utf8"),
);
const pkgVersion = typeof pkgJson.version === "string" ? pkgJson.version.trim() : null;

const tauriConf = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
);
const tauriVersion = typeof tauriConf.version === "string" ? tauriConf.version.trim() : null;

const tag = parseArgTag(process.argv);
const tagVersion = tag ? (tag.startsWith("v") ? tag.slice(1) : tag) : null;

const sources = [
  { label: "Cargo.toml [workspace.package]", value: cargoVersion },
  { label: "apps/desktop/package.json", value: pkgVersion },
  { label: "apps/desktop/src-tauri/tauri.conf.json", value: tauriVersion },
];
if (tag !== null) {
  sources.push({ label: `Git tag (${tag})`, value: tagVersion });
}

let failed = false;
for (const src of sources) {
  if (!src.value || !SEMVER_RE.test(src.value)) {
    console.error(`[version-parity] FAIL invalid SemVer in ${src.label}: ${String(src.value)}`);
    failed = true;
  }
}

const unique = new Set(sources.map((s) => s.value));
if (unique.size !== 1) {
  console.error("[version-parity] FAIL version mismatch across release manifests:");
  for (const src of sources) {
    console.error(`  - ${src.label}: ${src.value ?? "<missing>"}`);
  }
  failed = true;
}

if (failed) {
  process.exit(1);
}

console.log(
  `[version-parity] PASS all ${sources.length} version sources match: ${cargoVersion}`,
);
