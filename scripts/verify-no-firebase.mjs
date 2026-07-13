#!/usr/bin/env node
/**
 * verify-no-firebase.mjs — fail the build if any Firebase reference leaks
 * back into the local-edition source tree.
 *
 * Usage:  node scripts/verify-no-firebase.mjs
 *   CI hook:  "verify:no-firebase": "node scripts/verify-no-firebase.mjs"
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Patterns that indicate a Firebase dependency leak. We deliberately allow
// the strings inside `scripts/verify-no-firebase.mjs` itself and inside
// `CHANGELOG.md` (historical references).
const FORBIDDEN_PATTERNS = [
  /\bfirebase\b/i,
  /\bfirestore\b/i,
  /onAuthStateChanged/,
  /signInWithPopup/,
  /signInAnonymously/,
  /signOut\(/,
  /GoogleAuthProvider/,
  /getFirestore\(/,
  /getAuth\(/,
  /initializeApp\(/,
  /writeBatch\(/,
];

const SCAN_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.json', '.md']);
const SKIP_PATHS = new Set([
  'scripts/verify-no-firebase.mjs',
  'CHANGELOG.md',
  'README.md',
  'LICENSE',
  'package-lock.json',
  'TODO.md',
  'tests/smoke.spec.ts',
]);

// Lines that contain a forbidden pattern but are clearly not a real
// Firebase reference (e.g. the npm script name "verify:no-firebase").
const ALLOWLISTED_LINE_PATTERNS = [
  /verify:no-firebase/,
  /verify-no-firebase/,
];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === '.git' || entry === 'build') continue;
      out.push(...walk(full));
    } else if (SCAN_EXTS.has(extname(entry))) {
      out.push(full);
    }
  }
  return out;
}

let failures = 0;
for (const path of walk(ROOT)) {
  const rel = path.replace(ROOT + '/', '');
  if (SKIP_PATHS.has(rel)) continue;
  const txt = readFileSync(path, 'utf8');
  const lines = txt.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (ALLOWLISTED_LINE_PATTERNS.some(p => p.test(line))) continue;
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.test(line)) {
        console.error(`✗ ${rel}:${i + 1}  ${JSON.stringify(line.trim().slice(0, 80))}`);
        failures++;
      }
    }
  }
}

if (failures > 0) {
  console.error(`\nverify-no-firebase: ${failures} reference(s) found.`);
  process.exit(1);
} else {
  console.log('verify-no-firebase: clean. No Firebase references in the source tree.');
}