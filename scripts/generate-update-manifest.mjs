#!/usr/bin/env node
// Generate Ed25519-signed Canto update manifest (`canto-latest.json`), optional v0.5.x
// legacy bridge manifest (`latest.json` + `FireflyStage_<ver>_x64-setup.exe` copy),
// and optional `SHA256SUMS.txt` for the China-accessible Hong Kong mirror (`firefly.uliuli.cn`).
//
// Usage (normal Canto release):
//   node scripts/generate-update-manifest.mjs \
//     --version 0.6.0 \
//     --setup target/release/bundle/nsis/Canto_0.6.0_x64-setup.exe \
//     --notes-file target/release/release-notes.md \
//     --out target/release/canto-latest.json
//
// Usage (with v0.5.x -> Canto seamless bridge for legacy FireflyStage users):
//   node scripts/generate-update-manifest.mjs \
//     --version 0.6.0 \
//     --setup target/release/bundle/nsis/Canto_0.6.0_x64-setup.exe \
//     --notes-file target/release/release-notes.md \
//     --out target/release/canto-latest.json \
//     --emit-legacy-bridge
//
// Reads Ed25519 PKCS#8 PEM private key from env `FIREFLY_UPDATE_PRIVATE_KEY` or `--key-file <path>`.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_CANTO_REPO = 'Morphling0717/Canto';
const LEGACY_FIREFLY_REPO = 'Morphling0717/FireflyStage';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const val = argv[i + 1];
      if (val === undefined || val.startsWith('--')) {
        out[key] = 'true';
      } else {
        out[key] = val;
        i++;
      }
    }
  }
  return out;
}

export function canonicalPayload(manifest) {
  return JSON.stringify({
    schema: manifest.schema,
    version: manifest.version,
    title: manifest.title,
    publishedAt: manifest.publishedAt,
    notes: manifest.notes,
    releasePageUrl: manifest.releasePageUrl,
    windows: {
      fileName: manifest.windows.fileName,
      size: manifest.windows.size,
      sha256: manifest.windows.sha256,
      urls: manifest.windows.urls,
    },
  });
}

export function signManifest(manifest, privateKeyPem) {
  const payload = Buffer.from(canonicalPayload(manifest), 'utf8');
  const sig = crypto.sign(null, payload, privateKeyPem);
  return { ...manifest, signature: sig.toString('base64') };
}

function readPackageVersion() {
  const pkgPath = path.resolve(__dirname, '../apps/desktop/package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  return String(pkg.version || '').trim();
}

function run() {
  const args = parseArgs(process.argv.slice(2));
  const version = (args.version || readPackageVersion()).replace(/^[vV]/, '');
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid semver version: "${version}"`);
  }

  const defaultCantoSetup = path.resolve(__dirname, `../target/release/bundle/nsis/Canto_${version}_x64-setup.exe`);
  const defaultLegacySetup = path.resolve(__dirname, `../target/release/bundle/nsis/FireflyStage_${version}_x64-setup.exe`);
  const setupPath = path.resolve(
    args.setup || (fs.existsSync(defaultCantoSetup) ? defaultCantoSetup : defaultLegacySetup)
  );
  if (!fs.existsSync(setupPath)) {
    throw new Error(`Setup installer not found: ${setupPath}`);
  }

  const outPath = path.resolve(args.out || path.join(path.dirname(setupPath), 'canto-latest.json'));
  const feedOrigin = (args['feed-origin'] || 'https://firefly.uliuli.cn').replace(/\/+$/, '');
  const repo = (args.repo || DEFAULT_CANTO_REPO).trim();
  const title = (args.title || `歌匣 · Canto v${version}`).trim();
  const fileName = path.basename(setupPath);

  if (!/^(?:Canto|FireflyStage)_[0-9A-Za-z._-]+-setup\.exe$/.test(fileName)) {
    throw new Error(
      `Unexpected installer filename "${fileName}"; expected Canto_<ver>_x64-setup.exe or FireflyStage_<ver>_x64-setup.exe`
    );
  }

  const bytes = fs.readFileSync(setupPath);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex').toLowerCase();

  let notes = '';
  if (args['notes-file'] && fs.existsSync(args['notes-file'])) {
    const rawNotes = fs.readFileSync(args['notes-file'], 'utf8').replace(/\r\n/g, '\n').trim();
    notes = Array.from(rawNotes).slice(0, 2400).join('');
  }

  let privateKeyPem = process.env.FIREFLY_UPDATE_PRIVATE_KEY || '';
  if (!privateKeyPem && args['key-file']) {
    privateKeyPem = fs.readFileSync(path.resolve(args['key-file']), 'utf8');
  }
  if (!privateKeyPem.trim()) {
    throw new Error('Missing Ed25519 private key (set FIREFLY_UPDATE_PRIVATE_KEY or pass --key-file)');
  }

  const publishedAt = new Date().toISOString();
  const baseManifest = {
    schema: 1,
    version,
    title,
    publishedAt,
    notes,
    releasePageUrl: `https://github.com/${repo}/releases/tag/v${version}`,
    windows: {
      fileName,
      size: bytes.length,
      sha256,
      urls: [
        `${feedOrigin}/updates/${encodeURIComponent(fileName)}`,
        `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(fileName)}`,
      ],
    },
  };

  const signed = signManifest(baseManifest, privateKeyPem);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(signed, null, 2) + '\n', 'utf8');

  const emitLegacyBridge = args['emit-legacy-bridge'] === 'true' || Boolean(args['legacy-out']);
  let legacyFileName = null;
  if (emitLegacyBridge) {
    legacyFileName = fileName.startsWith('FireflyStage_')
      ? fileName
      : fileName.replace(/^Canto_/, 'FireflyStage_');
    const legacyOutPath = path.resolve(
      args['legacy-out'] || path.join(path.dirname(outPath), 'latest.json')
    );
    const legacyCopyDir = path.resolve(args['legacy-copy-dir'] || path.dirname(legacyOutPath));
    fs.mkdirSync(legacyCopyDir, { recursive: true });
    const legacySetupCopy = path.join(legacyCopyDir, legacyFileName);
    if (path.resolve(legacySetupCopy) !== path.resolve(setupPath)) {
      fs.copyFileSync(setupPath, legacySetupCopy);
    }

    // Shipped v0.5.0 / v0.5.1 clients strictly validate:
    //   1. fileName matches ^FireflyStage_...-setup\.exe$
    //   2. releasePageUrl path starts with /Morphling0717/FireflyStage/releases/
    //      (GitHub permanently 301-redirects this to Morphling0717/Canto)
    const legacyManifest = {
      schema: 1,
      version,
      title,
      publishedAt,
      notes,
      releasePageUrl: `https://github.com/${LEGACY_FIREFLY_REPO}/releases/tag/v${version}`,
      windows: {
        fileName: legacyFileName,
        size: bytes.length,
        sha256,
        urls: [
          `${feedOrigin}/updates/${encodeURIComponent(legacyFileName)}`,
          `https://github.com/${LEGACY_FIREFLY_REPO}/releases/download/v${version}/${encodeURIComponent(legacyFileName)}`,
        ],
      },
    };
    const signedLegacy = signManifest(legacyManifest, privateKeyPem);
    fs.mkdirSync(path.dirname(legacyOutPath), { recursive: true });
    fs.writeFileSync(legacyOutPath, JSON.stringify(signedLegacy, null, 2) + '\n', 'utf8');
    console.log(`Signed legacy v0.5.x bridge manifest written to ${legacyOutPath}`);
    console.log(`Legacy bridge installer copy written to ${legacySetupCopy}`);
  }

  if (args['sha256-out']) {
    const sums = [`${sha256}  ${fileName}`];
    if (legacyFileName && legacyFileName !== fileName) {
      sums.push(`${sha256}  ${legacyFileName}`);
    }
    if (args.msi && fs.existsSync(args.msi)) {
      const msiBytes = fs.readFileSync(args.msi);
      const msiSha = crypto.createHash('sha256').update(msiBytes).digest('hex').toLowerCase();
      sums.push(`${msiSha}  ${path.basename(args.msi)}`);
    }
    const shaOut = path.resolve(args['sha256-out']);
    fs.mkdirSync(path.dirname(shaOut), { recursive: true });
    fs.writeFileSync(shaOut, sums.join('\n') + '\n', 'utf8');
  }

  console.log(`Signed update manifest written to ${outPath}`);
  console.log(`version=${version} file=${fileName} size=${bytes.length} sha256=${sha256}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  run();
}
