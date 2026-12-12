'use strict';
// Twin feed simulator: posts a temperature reading for every active machine to the API,
// standing in for the hybrid digital twin's live output.
// Usage: npm run simulate              (every 10 s until Ctrl+C)
//        npm run simulate -- --once    (one round, then exit)
//        npm run simulate -- --interval 5 --drift heating   (push the heater upward)
const config = require('../server/config');

const args = process.argv.slice(2);
const once = args.includes('--once');
const intervalSec = Number(args[args.indexOf('--interval') + 1]) || 10;
const driftType = args.includes('--drift') ? args[args.indexOf('--drift') + 1] : null;
const baseUrl = process.env.API_URL || `http://localhost:${config.port}`;

if (!config.simApiKey) {
  console.error('SIM_API_KEY is not set in .env. Run "npm run setup" first.');
  process.exit(1);
}

const lastTemp = new Map();

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sim-Key': config.simApiKey },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${data.error || res.statusText}`);
  return data;
}

async function machines() {
  // The simulator has no user session; it uses the key-protected read-only list.
  const res = await fetch(`${baseUrl}/api/sim/machines`, { headers: { 'X-Sim-Key': config.simApiKey } });
  if (res.status === 401) {
    throw new Error('401 Unauthorized: SIM_API_KEY does not match the server. Use the value from the same .env file the server reads.');
  }
  if (!res.ok) throw new Error(`Cannot list machines: ${res.status}`);
  return (await res.json()).machines;
}

function nextTemperature(m) {
  const mid = (m.minTempC + m.maxTempC) / 2;
  const half = (m.maxTempC - m.minTempC) / 2;
  const prev = lastTemp.has(m.id) ? lastTemp.get(m.id) : (m.latestTempC ?? mid);
  const pull = (mid - prev) * 0.15; // tendency back to the middle of the band
  const noise = (Math.random() - 0.5) * half * 0.25;
  const drift = driftType && m.type === driftType ? half * 0.12 : 0;
  const t = Math.round((prev + (drift ? 0 : pull) + noise + drift) * 10) / 10;
  lastTemp.set(m.id, t);
  return t;
}

async function tick() {
  const list = (await machines()).filter((m) => m.active);
  for (const m of list) {
    const temperatureC = nextTemperature(m);
    const data = await postJson(`${baseUrl}/api/machines/${m.id}/readings`, { temperatureC });
    console.log(`${new Date().toLocaleTimeString()}  ${m.name.padEnd(26)} ${String(temperatureC).padStart(6)} °C  -> ${data.machineStatus}`);
  }
}

(async () => {
  try {
    await tick();
    if (once) return;
    console.log(`Posting every ${intervalSec}s to ${baseUrl}. Press Ctrl+C to stop.`);
    setInterval(() => tick().catch((e) => console.error('Simulator error:', e.message)), intervalSec * 1000);
  } catch (err) {
    const hint = /fetch failed|ECONNREFUSED/.test(err.message) ? ` (is the server running at ${baseUrl}?)` : '';
    console.error('Simulator error:', err.message + hint);
    process.exitCode = 1;
  }
})();
