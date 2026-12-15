#!/usr/bin/env node
// Try bugless-lite in one command: starts the demo app and the checklist server.
//   node demo/run.js         first run: find the two planted bugs
//   node demo/run.js again   recheck on the fixed app, with "before / what was fixed" on each step
//   add --fresh to start the run over (otherwise your marks are kept)
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const again = process.argv.includes('again');
const name = again ? 'demo-login-again' : 'demo-login';
const runDir = path.join(__dirname, '.bugless', 'threads', name);

if (process.argv.includes('--fresh')) fs.rmSync(runDir, { recursive: true, force: true });
if (!fs.existsSync(path.join(runDir, 'steps.json'))) {
  fs.mkdirSync(runDir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, again ? 'steps-again.json' : 'steps.json'), path.join(runDir, 'steps.json'));
}

const kids = [];
const start = (args, env) => {
  const p = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  kids.push(p);
  return p;
};
start([path.join(__dirname, 'app.js')], { FIXED: again ? '1' : '0' });
console.log(`\nrun: ${path.relative(process.cwd(), runDir)}`);
const page = start([path.join(__dirname, '..', 'skills', 'bugless-lite', 'server.js'), runDir, ...process.argv.filter((a) => a === '--no-open')]);
console.log('In the opened tab press «Открыть список шагов», or open the bugless-lite extension side panel.');
console.log('Ctrl+C stops both.\n');

page.on('exit', () => { // «Завершить» in the checklist ends the run
  console.log(`\nresults: ${path.join(runDir, 'results.json')}`);
  kids.forEach((k) => k.kill());
});
process.on('SIGINT', () => { kids.forEach((k) => k.kill()); process.exit(0); });
