#!/usr/bin/env node
// Sets or updates the salted scrypt login password hash stored in the
// persistent local SQLite database (data/linkflow.sqlite) for the standalone
// Termux server (server.mjs), and clears any active sessions.
//
// Usage:
//   node scripts/set-password.mjs          (prompts interactively)
//   printf '%s\n' 'NEWPASS' | node scripts/set-password.mjs --stdin

import readline from 'node:readline';
import { openDatabase } from '../runtime/db.js';
import { hashPassword } from '../runtime/security.js';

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
  const store = openDatabase();
  try {
    store.setMeta('auth_password_hash', hashPassword(password));
    store.clearAllSessions();
    console.log(`Dashboard login password updated in ${store.dbPath} (salted scrypt hash). Active sessions cleared.`);
  } finally {
    store.close();
  }
}

main().catch((err) => {
  console.error('Failed to update password:', err.message);
  process.exit(1);
});
