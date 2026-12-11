'use strict';
// Minimal MCP stdio server (newline-delimited JSON-RPC), zero dependencies.
const path = require('path');
const { analyze, ladder, harvestDebt, renderMarkdown } = require('./lz3');

const TOOLS = [
  {
    name: 'lz3_audit',
    description: 'Audit a directory for over-engineering: dead exports, duplicate blocks, single-use wrappers, unused/native-replaceable dependencies, long functions, empty catches. Returns a 0-100 lean score and ranked findings. Findings are candidates to verify, not proof.',
    inputSchema: { type: 'object', properties: { dir: { type: 'string', description: 'Directory to audit (default: current directory)' } } }
  },
  {
    name: 'lz3_ladder',
    description: 'Before writing new code for a task, check the ladder: does it need to exist, is it already in the codebase, does the platform do it natively, is a dependency already covering it, can it be a few inline lines?',
    inputSchema: { type: 'object', properties: { task: { type: 'string' }, dir: { type: 'string' } }, required: ['task'] }
  },
  {
    name: 'lz3_debt',
    description: 'Harvest TODO/FIXME/HACK/shortcut markers from a directory into a ledger with file and line.',
    inputSchema: { type: 'object', properties: { dir: { type: 'string' } } }
  },
  {
    name: 'lz3_report',
    description: 'Full Markdown audit report for a directory, ready to paste into a PR or issue.',
    inputSchema: { type: 'object', properties: { dir: { type: 'string' } } }
  }
];

function run(readTree) {
  process.stdout.on('error', () => process.exit(0)); // client went away
  const send = obj => process.stdout.write(JSON.stringify(obj) + '\n');
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (e) { continue; }
      handle(msg);
    }
  });
  function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
  function handle(msg) {
    const { id, method, params } = msg;
    if (method === 'initialize') {
      reply(id, {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'lz3', version: '1.0.0' }
      });
    } else if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      // no reply
    } else if (method === 'ping') {
      reply(id, {});
    } else if (method === 'tools/list') {
      reply(id, { tools: TOOLS });
    } else if (method === 'tools/call') {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      try {
        const dir = path.resolve(args.dir || '.');
        let text;
        if (name === 'lz3_audit') {
          const r = analyze(readTree(dir));
          text = JSON.stringify({ score: r.score, grade: r.grade, verdict: r.verdict,
            codeLines: r.codeLines, removableLines: r.removableLines, findings: r.findings }, null, 2);
        } else if (name === 'lz3_ladder') {
          text = JSON.stringify(ladder(args.task || '', readTree(dir)), null, 2);
        } else if (name === 'lz3_debt') {
          text = JSON.stringify(harvestDebt(readTree(dir)), null, 2);
        } else if (name === 'lz3_report') {
          text = renderMarkdown(analyze(readTree(dir)), 'LZ-3 audit — ' + path.basename(dir));
        } else {
          throw new Error('unknown tool: ' + name);
        }
        reply(id, { content: [{ type: 'text', text }] });
      } catch (err) {
        reply(id, { content: [{ type: 'text', text: 'Error: ' + err.message }], isError: true });
      }
    } else if (id != null) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + method } });
    }
  }
}

module.exports = { run, TOOLS };
