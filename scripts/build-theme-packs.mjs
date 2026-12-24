#!/usr/bin/env node
/**
 * Canto Declarative Theme Pack SDK Builder & 7-Layer Static Verifier (`declarative:v1` & `v2`).
 *
 * Zero external npm dependencies: uses pure Node.js `fs`, `path`, and `zlib.deflateRawSync`
 * to validate unpacked theme pack directories against Canto's Zero-JS 7-Layer Security Sandbox
 * and build deterministic `.canto-theme.zip` archives into `theme-packs/dist/`.
 *
 * Usage:
 *   node scripts/build-theme-packs.mjs                 # Verify & package all packs in theme-packs/examples/
 *   node scripts/build-theme-packs.mjs --verify-all    # Strict verification + build all official packs
 *   node scripts/build-theme-packs.mjs --verify <dir>  # Verify a single unpacked theme folder
 *   node scripts/build-theme-packs.mjs --pack <dir>    # Verify & build <id>.canto-theme.zip from <dir>
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const EXAMPLES_DIR = path.join(REPO_ROOT, "theme-packs", "examples");
const DIST_DIR = path.join(REPO_ROOT, "theme-packs", "dist");

const ALLOWED_EXTS = new Set(["json", "css", "png", "webp", "svg", "woff2", "txt", "md"]);
const ALLOWED_DOCS = new Set(["LICENSE", "NOTICE", "README", "COPYING", "AUTHORS", "CHANGELOG"]);
const RESERVED_IDS = new Set([
  "registry",
  "tmp",
  "temp",
  "builtin",
  "system",
  "api",
  "default",
  "transparent",
  "canvas",
  "blank",
  "nocturne",
  "morpho",
  "velvet_lace",
  "astral",
  "sakura",
  "cyber",
  "playbill",
  "pastel",
]);

const MAX_FILES = 120;
const MAX_SINGLE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const MAX_SINGLE_DIM = 2048;
const MAX_TOTAL_PIXELS = 24_000_000;

// CRC32 lookup table for standard PKZIP creation
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildDeterministicZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const sorted = [...entries].sort((a, b) => a.relPath.localeCompare(b.relPath));
  for (const item of sorted) {
    const nameBuf = Buffer.from(item.relPath, "utf8");
    const raw = item.bytes;
    const crc = crc32(raw);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = compressed.length < raw.length;
    const body = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10); // mod time (deterministic)
    lh.writeUInt16LE(0x5998, 12); // mod date
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    localParts.push(lh, nameBuf, body);

    // Central directory header (46 bytes + name)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5998, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);

    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function parsePngDim(buf, relPath) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig) || buf.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error(`Invalid PNG header in ${relPath}`);
  }
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function collectPackFiles(rootDir) {
  const entries = [];
  function walk(cur) {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      if (ent.name === ".DS_Store" || ent.name === "Thumbs.db" || ent.name.startsWith("._")) continue;
      if (ent.isSymbolicLink()) {
        throw new Error(`Symlinks are forbidden inside theme packs: ${ent.name}`);
      }
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        const relPath = path.relative(rootDir, full).split(path.sep).join("/");
        entries.push({ relPath, bytes: fs.readFileSync(full) });
      }
    }
  }
  walk(rootDir);
  return entries;
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ");
}

export function verifyThemePackDir(packDir) {
  if (!fs.existsSync(packDir) || !fs.statSync(packDir).isDirectory()) {
    throw new Error(`Directory not found: ${packDir}`);
  }
  const entries = collectPackFiles(packDir);
  if (entries.length === 0) throw new Error(`${packDir}: pack is empty`);
  if (entries.length > MAX_FILES) throw new Error(`${packDir}: exceeds ${MAX_FILES} files`);

  const fileMap = new Map();
  let totalBytes = 0;
  let totalPixels = 0;

  for (const e of entries) {
    if (e.bytes.length > MAX_SINGLE_BYTES) {
      throw new Error(`${e.relPath}: exceeds 4 MB single-file cap`);
    }
    totalBytes += e.bytes.length;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new Error(`${packDir}: exceeds 24 MB uncompressed cap`);
    }

    const base = path.posix.basename(e.relPath);
    const ext = path.posix.extname(base).slice(1).toLowerCase();
    if (ext) {
      if (!ALLOWED_EXTS.has(ext)) {
        throw new Error(`Zero-JS sandbox violation: disallowed .${ext} file (${e.relPath})`);
      }
    } else if (!ALLOWED_DOCS.has(base.toUpperCase())) {
      throw new Error(`Disallowed extensionless file: ${e.relPath}`);
    }

    if (ext === "png") {
      const { w, h } = parsePngDim(e.bytes, e.relPath);
      if (w > MAX_SINGLE_DIM || h > MAX_SINGLE_DIM) {
        throw new Error(`${e.relPath}: ${w}x${h} exceeds 2048x2048 limit`);
      }
      totalPixels += w * h;
      if (totalPixels > MAX_TOTAL_PIXELS) {
        throw new Error(`${packDir}: total raster pixels exceed 24 MP cap`);
      }
    } else if (ext === "svg") {
      const txt = e.bytes.toString("utf8");
      const low = txt.toLowerCase();
      if (!low.includes("<svg")) throw new Error(`${e.relPath}: missing <svg>`);
      for (const bad of ["<script", "<foreignobject", "<iframe", "javascript:", "<!entity"]) {
        if (low.includes(bad)) throw new Error(`${e.relPath}: forbidden SVG construct ${bad}`);
      }
      if (/(?:^|[\s<])on[a-z0-9_]+\s*=/i.test(txt)) {
        throw new Error(`${e.relPath}: forbidden inline on*= event handler`);
      }
    }
    fileMap.set(e.relPath, e.bytes);
  }

  if (!fileMap.has("theme.json")) {
    throw new Error(`${packDir}: missing root theme.json`);
  }
  const manifest = JSON.parse(fileMap.get("theme.json").toString("utf8"));
  if (![1, 2].includes(manifest.themeApiVersion)) {
    throw new Error(`theme.json: invalid themeApiVersion ${manifest.themeApiVersion}`);
  }
  if (!["declarative:v1", "declarative:v2"].includes(manifest.renderMode)) {
    throw new Error(`theme.json: invalid renderMode ${manifest.renderMode}`);
  }
  const id = String(manifest.id || "").trim();
  if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(id) || RESERVED_IDS.has(id)) {
    throw new Error(`theme.json: invalid or reserved id "${id}"`);
  }

  const checkRelAsset = (raw, label) => {
    if (!raw) return;
    const norm = String(raw).trim().replace(/^\.\//, "");
    if (!fileMap.has(norm)) {
      throw new Error(`theme.json ${label} references missing file "${norm}"`);
    }
  };

  for (const [idx, layer] of (manifest.layers || []).entries()) {
    checkRelAsset(layer.src, `layers[${idx}].src`);
  }
  if (manifest.stageMask && typeof manifest.stageMask === "object") {
    for (const k of ["portrait", "handscroll", "landscape"]) {
      checkRelAsset(manifest.stageMask[k], `stageMask.${k}`);
    }
  }
  if (manifest.ceremony && typeof manifest.ceremony === "object") {
    for (const k of [
      "giftHaloAsset",
      "guardHaloAsset",
      "giftBurstWebp",
      "guardBurstWebp",
      "scBurstWebp",
    ]) {
      checkRelAsset(manifest.ceremony[k], `ceremony.${k}`);
    }
  }
  if (manifest.fx && Array.isArray(manifest.fx.customSprites)) {
    for (const [idx, sp] of manifest.fx.customSprites.entries()) {
      checkRelAsset(typeof sp === "string" ? sp : sp?.src, `fx.customSprites[${idx}]`);
    }
  }
  const comp = manifest.components || {};
  if (comp.nineSliceFrame) checkRelAsset(comp.nineSliceFrame.src, "components.nineSliceFrame.src");
  for (const k of [
    "cardOrnament",
    "governorCrest",
    "admiralBadge",
    "captainBadge",
    "fanBadge",
    "giftSeal",
    "superChatSeal",
    "guardSeal",
    "blindBoxSeal",
    "redPocketSeal",
    "boardHeroOrnament",
    "vinylCenterLabel",
  ]) {
    checkRelAsset(comp[k], `components.${k}`);
  }

  const cssFiles = [];
  if (manifest.styleCss) cssFiles.push(manifest.styleCss);
  for (const s of manifest.styles || []) {
    if (!cssFiles.includes(s)) cssFiles.push(s);
  }
  for (const rawCssPath of cssFiles) {
    const norm = rawCssPath.replace(/^\.\//, "");
    if (!fileMap.has(norm)) throw new Error(`Missing stylesheet "${norm}"`);
    const uncommented = stripCssComments(fileMap.get(norm).toString("utf8"));
    if (uncommented.includes("\\")) {
      throw new Error(`${norm}: backslash escapes are forbidden in declarative CSS`);
    }
    if (/\bposition\s*:\s*fixed\b/i.test(uncommented)) {
      throw new Error(`${norm}: position: fixed is forbidden`);
    }
    for (const m of uncommented.matchAll(/\bz-index\s*:\s*(-?\d+)/gi)) {
      if (Number(m[1]) > 100) throw new Error(`${norm}: z-index ${m[1]} exceeds 100 cap`);
    }
    for (const m of uncommented.matchAll(/url\(\s*([^)]+?)\s*\)/gi)) {
      const target = m[1].trim().replace(/^['"]|['"]$/g, "").trim();
      if (target.startsWith("#")) continue;
      if (/^(https?:|\/\/|data:|javascript:|file:)/i.test(target)) {
        throw new Error(`${norm}: external or data url(${target}) is forbidden`);
      }
      const assetNorm = target.split(/[?#]/)[0].replace(/^\.\//, "");
      if (!fileMap.has(assetNorm)) {
        throw new Error(`${norm}: url(${target}) references missing file "${assetNorm}"`);
      }
    }
  }

  return { id, manifest, entries, totalBytes, totalPixels };
}

function packOneDirectory(packDir, outDir) {
  const report = verifyThemePackDir(packDir);
  fs.mkdirSync(outDir, { recursive: true });
  const zipBuf = buildDeterministicZip(report.entries);
  const outPath = path.join(outDir, `${report.id}.canto-theme.zip`);
  fs.writeFileSync(outPath, zipBuf);
  return { ...report, outPath, zipBytes: zipBuf.length };
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--verify" && args[1]) {
    const r = verifyThemePackDir(path.resolve(args[1]));
    console.log(
      `[theme-pack-sdk] PASS ${r.id} (${r.entries.length} files, ${(r.totalBytes / 1024).toFixed(1)} KB, ${(r.totalPixels / 1e6).toFixed(2)} MP)`,
    );
    return;
  }
  if (args[0] === "--pack" && args[1]) {
    const outDir = args[2] ? path.resolve(args[2]) : DIST_DIR;
    const r = packOneDirectory(path.resolve(args[1]), outDir);
    console.log(
      `[theme-pack-sdk] PACKED ${r.id} -> ${r.outPath} (${(r.zipBytes / 1024).toFixed(1)} KB)`,
    );
    return;
  }

  const subdirs = fs
    .readdirSync(EXAMPLES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(EXAMPLES_DIR, d.name, "theme.json")))
    .map((d) => path.join(EXAMPLES_DIR, d.name))
    .sort();

  if (subdirs.length === 0) {
    throw new Error(`No theme pack directories found in ${EXAMPLES_DIR}`);
  }

  let count = 0;
  for (const dir of subdirs) {
    const r = packOneDirectory(dir, DIST_DIR);
    count++;
    console.log(
      `[theme-pack-sdk] PASS & PACKED [${count}/${subdirs.length}] ${r.id} (${r.manifest.name}) | ${r.entries.length} files | ${(r.totalPixels / 1e6).toFixed(2)} MP | zip=${(r.zipBytes / 1024).toFixed(1)} KB`,
    );
  }
  console.log(`[theme-pack-sdk] ALL ${count} OFFICIAL REFERENCE & STARTER THEME PACKS BUILT.`);
}

main();
