import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getBase58Encoder } from '@solana/kit';

const privateName = /^(?:\.env.*|\.npmrc|credentials|id(?:\.json|_(?:rsa|ed25519|ecdsa))|.*(?:wallet|keypair|mnemonic|secret[-_]?key).*\.(?:json|txt)|.*\.(?:key|pem|p12|pfx))$/i;
const protectedDirectories = new Set(['.aws', '.ssh', '.gnupg', '.solana']);
const patterns = [
  ['private key material', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:0x)?[0-9a-f]{64}\b/i],
  ['API credential', /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|xox[baprs]-[A-Za-z0-9-]{12,})\b/],
  ['possible assigned secret', /(?:private[_-]?key|secret[_-]?key|mnemonic|seed(?:phrase)?|BIQ_SOLANA_KEYPAIR_JSON)["']?\s*[:=]\s*["'][1-9A-HJ-NP-Za-km-z]{32,44}["']/i],
];

const verifiedReceipt = 'https://explorer.solana.com/tx/57U5t3dZcVzN7ZA9Bnai6HwS34iT5P7aZprD8TU6re1GeFXAVEuAoU2zXHbUvB3Q96Q4yytDGZtjoMcXnF6kWryN';

export function contentFinding(content, filename) {
  content = content.replaceAll(verifiedReceipt, ' ');
  if (filename === 'package-lock.json') {
    content = content.replace(/"integrity"\s*:\s*"sha512-[A-Za-z0-9+/]{86}=="/g, '');
  }
  for (const [reason, pattern] of patterns) if (pattern.test(content)) return reason;
  for (const [token] of content.matchAll(/(?<![A-Za-z0-9_])[1-9A-HJ-NP-Za-km-z]{64,88}(?![A-Za-z0-9_])/g)) {
    if (getBase58Encoder().encode(token).length === 64) return 'possible base58 keypair or signature';
  }
  for (const [array] of content.matchAll(/\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/g)) {
    if (array.slice(1, -1).split(',').every(n => Number(n) <= 255)) return 'possible 64-byte JSON keypair';
  }
  return null;
}

export async function scan(root) {
  const findings = [];
  let files = 0;
  function flag(path, reason) { findings.push({ file: relative(root, path), reason }); }
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) { flag(path, 'symbolic link'); continue; }
      if (privateName.test(entry.name)) { flag(path, 'credential filename'); continue; }
      if (entry.isDirectory()) {
        if (['.git', 'node_modules'].includes(entry.name)) continue;
        if (protectedDirectories.has(entry.name)) {
          if ((await readdir(path)).length) flag(path, 'private configuration directory');
        } else await walk(path);
      } else if (entry.isFile()) {
        files++;
        const reason = contentFinding(await readFile(path, 'utf8'), entry.name);
        if (reason) flag(path, reason);
      } else flag(path, 'non-regular file');
    }
  }
  await walk(root);
  return { files, findings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { files, findings } = await scan(process.cwd());
  for (const item of findings) console.error(item.file + ' (' + item.reason + ')');
  console.log('Secret scan checked ' + files + ' files. Findings: ' + findings.length + '.');
  if (findings.length) process.exitCode = 1;
}
