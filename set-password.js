// Set or change the admin password: node set-password.js '<new password>'
// Stores only a salted scrypt hash next to the data; everyone signed in is logged out.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PASSWORD_FILE, hashPassword } = require('./auth');

const password = process.argv[2];
if (!password || password.length < 8) { console.error('Usage: node set-password.js <password of 8+ characters>'); process.exit(1); }
const salt = crypto.randomBytes(16).toString('hex');
fs.mkdirSync(path.dirname(PASSWORD_FILE), { recursive: true });
fs.writeFileSync(PASSWORD_FILE, JSON.stringify({ salt, hash: hashPassword(password, salt) }), { mode: 0o600 });
console.log('Admin password saved to ' + PASSWORD_FILE);
