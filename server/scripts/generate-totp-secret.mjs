// Genera un secreto TOTP para MONITOR_TOTP_SECRET y el enlace para Google Authenticator / Authy.
// Uso: node scripts/generate-totp-secret.mjs [usuario]
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const bytes = crypto.randomBytes(20);
let bits = 0;
let value = 0;
let secret = '';
for (const byte of bytes) {
  value = (value << 8) | byte;
  bits += 8;
  while (bits >= 5) {
    secret += ALPHABET[(value >>> (bits - 5)) & 31];
    bits -= 5;
  }
}
if (bits > 0) secret += ALPHABET[(value << (5 - bits)) & 31];

const account = process.argv[2] || 'admin';
const issuer = 'VPS Monitor';
const uri = `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

console.log('\nMONITOR_TOTP_SECRET=' + secret);
console.log('\nCargalo en Google Authenticator / Authy con "Ingresar clave de configuración"');
console.log('o generá un QR a partir de este enlace (sin compartirlo):\n');
console.log(uri + '\n');
