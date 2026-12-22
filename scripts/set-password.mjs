#!/usr/bin/env node
// Sets or updates the salted scrypt password hash stored in .auth.json (gitignored)
// for the local preview / Termux server (server.mjs).
//
// Usage:
//   node scripts/set-password.mjs          (prompts interactively)
//   printf '%s\n' 'NEWPASS' | node scripts/set-password.mjs --stdin

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUTH_FILE = path.join(ROOT, '.auth.json');

function readFromStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data.trim()));
  });
}

function promptPassword() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Enter new dashboard login password (min 4 chars): ', (answer) => {
      rl.close();
      resolve(String(answer || '').trim());
    });
  });
}

async function main() {
  const password = process.argv.includes('--stdin') ? await readFromStdin() : await promptPassword();
  if (!password || password.length < 4 || password.length > 128) {
    console.error('Error: Password must be between 4 and 128 characters.');
    process.exit(1);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const record = {
    algorithm: 'scrypt',
    salt,
    hash,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(AUTH_FILE, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  console.log('Dashboard login password updated in .auth.json (salted scrypt hash).');
}

main().catch((err) => {
  console.error('Failed to update password:', err.message);
  process.exit(1);
});
