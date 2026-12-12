'use strict';
// Creates .env with random secrets if it does not exist yet. Safe to run more than once.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  console.log('.env already exists - leaving it unchanged.');
  process.exit(0);
}
const words = ['heater', 'mould', 'sheet', 'forming', 'cooling', 'twin', 'line', 'cup'];
const demoPassword = `${words[crypto.randomInt(words.length)]}-${crypto.randomBytes(3).toString('hex')}-${crypto.randomInt(10, 99)}`;
const content = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8')
  .replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}`)
  .replace(/^SIM_API_KEY=.*$/m, `SIM_API_KEY=${crypto.randomBytes(16).toString('hex')}`)
  .replace(/^DEMO_PASSWORD=.*$/m, `DEMO_PASSWORD=${demoPassword}`);
fs.writeFileSync(envPath, content, { mode: 0o600 });
console.log('Created .env with random SESSION_SECRET, SIM_API_KEY and DEMO_PASSWORD.');
