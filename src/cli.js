#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { analyze, ladder, harvestDebt, renderMarkdown } = require('./lz3');

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', 'vendor', '__pycache__', '.venv']);
const MAX_BYTES = 1024 * 1024;

function readTree(root) {
  const files = [];
  const walk = dir => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.github') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(full); }
      else if (e.isFile()) {
        try {
          if (fs.statSync(full).size > MAX_BYTES) continue;
          files.push({ path: path.relative(root, full).split(path.sep).join('/'), content: fs.readFileSync(full, 'utf8') });
        } catch (err) { void err; /* unreadable file: skip, audit continues */ }
      }
    }
  };
  const stat = fs.statSync(root);
  if (stat.isFile()) files.push({ path: path.basename(root), content: fs.readFileSync(root, 'utf8') });
  else walk(root);
  return files;
}

function printReport(r) {
  console.log(`LZ-3 lean score: ${r.score}/100 (${r.grade})`);
  console.log(`${r.files} code files · ${r.codeLines} code lines · ${r.functions} functions · ~${r.removableLines} removable lines`);
  const langs = Object.entries(r.languages).sort((a, b) => b[1] - a[1]);
  if (langs.length) console.log('Languages: ' + langs.map(([k, v]) => `${k} ${v}`).join(' · '));
  console.log('\n' + r.verdict + '\n');
  for (const f of r.findings) {
    console.log(`[${f.severity}] ${f.kind}${f.path ? ' ' + f.path + (f.line ? ':' + f.line : '') : ''}`);
    console.log('  ' + f.message);
  }
  if (!r.findings.length) console.log('No findings.');
  console.log('\nStatic scan only: verify each candidate before deleting (public APIs and dynamic dispatch are invisible here).');
}

function serve(port) {
  const root = path.join(__dirname, '..');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    const map = { '/': 'web/index.html', '/index.html': 'web/index.html', '/lz3.js': 'src/lz3.js' };
    const rel = map[url];
    if (!rel) { res.writeHead(404); res.end('not found'); return; }
    fs.readFile(path.join(root, rel), (err, data) => {
      if (err) { res.writeHead(500); res.end('error'); return; }
      res.writeHead(200, { 'Content-Type': types[path.extname(rel)] || 'text/plain' });
      res.end(data);
    });
  });
  server.listen(port, () => console.log(`LZ-3 studio at http://localhost:${port}`));
}

function usage() {
  console.log(`LZ-3 — measure the code you could delete

Usage:
  lz3 audit [dir] [--json] [--md <file>] [--fail-under <score>]
  lz3 debt [dir]
  lz3 ladder "<task>" [dir]
  lz3 serve [--port 4173]
  lz3 mcp            (stdio MCP server for coding agents)`);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--json') flags.json = true;
    else if (rest[i] === '--md') flags.md = rest[++i];
    else if (rest[i] === '--fail-under') flags.failUnder = Number(rest[++i]);
    else if (rest[i] === '--port') flags.port = Number(rest[++i]);
    else positional.push(rest[i]);
  }
  if (cmd === 'audit' || cmd === undefined) {
    const dir = path.resolve(positional[0] || '.');
    const report = analyze(readTree(dir));
    if (flags.json) console.log(JSON.stringify(report, null, 2));
    else printReport(report);
    if (flags.md) { fs.writeFileSync(flags.md, renderMarkdown(report, 'LZ-3 audit — ' + path.basename(dir))); console.log('Wrote ' + flags.md); }
    if (flags.failUnder != null && report.score < flags.failUnder) {
      console.error(`Score ${report.score} is below --fail-under ${flags.failUnder}`);
      process.exit(1);
    }
  } else if (cmd === 'debt') {
    const debt = harvestDebt(readTree(path.resolve(positional[0] || '.')));
    if (!debt.length) console.log('No TODO/FIXME/shortcut markers found. Either very clean, or nobody writes them down.');
    for (const d of debt) console.log(`${d.kind.padEnd(8)} ${d.path}:${d.line}${d.note ? ' — ' + d.note : ''}`);
    if (debt.length) console.log(`\n${debt.length} deferred item(s). Later is a date, not a plan — pick one.`);
  } else if (cmd === 'ladder') {
    if (!positional[0]) { console.error('Usage: lz3 ladder "<task>" [dir]'); process.exit(2); }
    const files = readTree(path.resolve(positional[1] || '.'));
    const r = ladder(positional[0], files);
    console.log('Task: ' + r.task + '\n');
    for (const s of r.steps) console.log(`${s.rung}. ${s.question}\n   ${s.answer}`);
    if (r.matches.length) {
      console.log('\nPossible existing matches:');
      for (const m of r.matches) console.log(`  ${m.name} — ${m.path}:${m.line} (matched: ${m.matched.join(', ')})`);
    }
    console.log('\nRecommendation: ' + r.recommendation);
  } else if (cmd === 'serve') {
    serve(flags.port || 4173);
  } else if (cmd === 'mcp') {
    require('./mcp').run(readTree);
  } else if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    usage();
  } else {
    console.error('Unknown command: ' + cmd);
    usage();
    process.exit(2);
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { readTree, main };
