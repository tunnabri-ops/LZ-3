'use strict';
const assert = require('assert');
const { analyze, ladder, harvestDebt, findDuplicates, extractFunctions, countLines, renderMarkdown } = require('../src/lz3');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failed++; console.log('FAIL - ' + name + ': ' + e.message); }
}
const kinds = r => r.findings.map(f => f.kind);

test('countLines separates code/comment/blank', () => {
  const c = countLines('const a = 1;\n// hi\n\n# py comment\nreturn a;');
  assert.deepStrictEqual(c, { code: 2, comment: 2, blank: 1, total: 5 });
});

test('clean small file scores high with no findings', () => {
  const r = analyze([{ path: 'a.js', content: 'function add(a, b) {\n  return a + b;\n}\nconsole.log(add(1, 2), add(3, 4));' }]);
  assert.strictEqual(r.score, 100);
  assert.strictEqual(r.findings.length, 0);
});

test('dead export is flagged, used export is not', () => {
  const r = analyze([
    { path: 'lib.js', content: 'export function usedFn() { return 1; }\nexport function deadFn() { return 2; }' },
    { path: 'app.js', content: "import { usedFn } from './lib.js';\nconsole.log(usedFn());" }
  ]);
  assert.ok(r.deadExports.some(d => d.name === 'deadFn'));
  assert.ok(!r.deadExports.some(d => d.name === 'usedFn'));
});

test('empty catch is high severity', () => {
  const r = analyze([{ path: 'a.js', content: 'function f() {\n  try { risky(); } catch (e) {}\n}\nf(); f();' }]);
  const f = r.findings.find(x => x.kind === 'empty-catch');
  assert.ok(f && f.severity === 'high');
});

test('wrapper function is flagged with removable lines', () => {
  const r = analyze([{ path: 'a.js', content:
    'function inner(x) { return x * 2; }\nfunction wrapIt(x) {\n  return inner(x);\n}\nconsole.log(wrapIt(3));' }]);
  const f = r.findings.find(x => x.kind === 'wrapper');
  assert.ok(f && f.removable > 0);
});

test('duplicate blocks are found with removable estimate', () => {
  const block = ['  let sum = 0;', '  for (const item of items) {', '    if (item.active) {',
    '      sum += item.price * item.qty;', '    }', '  }', '  return sum;'].join('\n');
  const r = analyze([{ path: 'a.js', content: `function totalA(items) {\n${block}\n}\nfunction totalB(items) {\n${block}\n}\nconsole.log(totalA([]), totalB([]));` }]);
  assert.ok(kinds(r).includes('duplicate'));
  assert.ok(r.removableLines >= 6);
});

test('findDuplicates needs at least two copies', () => {
  const files = [{ path: 'a.js', content: 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\nconst f = 6;' }];
  assert.strictEqual(findDuplicates(files).length, 0);
});

test('unused dependency and native swap are flagged', () => {
  const r = analyze([
    { path: 'package.json', content: JSON.stringify({ dependencies: { moment: '^2.0.0', 'left-pad': '^1.0.0', express: '^4.0.0' } }) },
    { path: 'app.js', content: "const express = require('express');\nconst app = express();\nconsole.log(app);" }
  ]);
  assert.ok(r.unusedDeps.includes('moment'));
  assert.ok(!r.unusedDeps.includes('express'));
  assert.ok(r.swaps.some(s => s.dep === 'left-pad' && /padStart/.test(s.instead)));
});

test('bad package.json is reported, not crashed on', () => {
  const r = analyze([{ path: 'package.json', content: '{nope' }, { path: 'a.js', content: 'const x = 1;' }]);
  assert.ok(kinds(r).includes('bad-package-json'));
});

test('debt harvest finds TODO/FIXME/shortcut with lines', () => {
  const debt = harvestDebt([{ path: 'a.js', content: '// TODO: later\nconst x = 1; // FIXME broken\n// shortcut: revisit when load grows\nconst TODO = 2;' }]);
  assert.strictEqual(debt.length, 3);
  assert.strictEqual(debt[0].line, 1);
  assert.strictEqual(debt[1].kind, 'FIXME');
});

test('commented-out code block is flagged', () => {
  const src = ['// const old = compute();', '// if (old) { return old; }', '// return fallback;', 'const x = 1;'].join('\n');
  const r = analyze([{ path: 'a.js', content: src }]);
  assert.ok(kinds(r).includes('commented-code'));
});

test('long function is flagged', () => {
  const body = Array.from({ length: 70 }, (_, i) => `  acc += ${i};`).join('\n');
  const r = analyze([{ path: 'a.js', content: `function big() {\n  let acc = 0;\n${body}\n  return acc;\n}\nbig(); big();` }]);
  assert.ok(kinds(r).includes('long-function'));
});

test('deep nesting is flagged', () => {
  const src = 'function f() {\n' + Array.from({ length: 9 }, (_, i) => '  '.repeat(i + 1) + `if (x${i}) {`).join('\n') + '\n}';
  const r = analyze([{ path: 'a.js', content: src }]);
  assert.ok(kinds(r).includes('deep-nesting'));
});

test('python functions and wrappers are extracted', () => {
  const fns = extractFunctions({ path: 'a.py', content: 'def wrap(x):\n    return inner(x)\n\ndef big(x):\n    y = x + 1\n    return y\n' });
  assert.strictEqual(fns.length, 2);
  assert.strictEqual(fns[0].wrapper, true);
  assert.strictEqual(fns[1].bodyLines, 2);
});

test('score drops with findings and grade follows', () => {
  const r = analyze([{ path: 'a.js', content: 'export function dead() { return 1; }\ntry { x(); } catch (e) {}' }]);
  assert.ok(r.score < 100 && r.score >= 0);
  assert.ok(typeof r.grade === 'string' && r.grade.length > 0);
});

test('ladder: date picker stops at native hint', () => {
  const r = ladder('add a date picker to the form', []);
  assert.ok(r.nativeHint && /type="date"/.test(r.nativeHint));
  assert.ok(/rung 3/.test(r.recommendation));
});

test('ladder: existing function match stops at rung 2', () => {
  const files = [{ path: 'util.js', content: 'function formatCurrency(n) {\n  return String(n);\n}' }];
  const r = ladder('format currency for invoices', files);
  assert.ok(r.matches.some(m => m.name === 'formatCurrency'));
  assert.ok(/rung 2/.test(r.recommendation));
});

test('ladder: unknown task falls through to build-minimum', () => {
  const r = ladder('teleport the warehouse inventory', []);
  assert.strictEqual(r.nativeHint, null);
  assert.ok(/minimum/.test(r.recommendation));
  assert.strictEqual(r.steps.length, 6);
});

test('markdown report contains score, findings and honesty note', () => {
  const r = analyze([{ path: 'a.js', content: 'try { x(); } catch (e) {}' }]);
  const md = renderMarkdown(r, 'Test audit');
  assert.ok(md.includes('# Test audit'));
  assert.ok(md.includes('Lean score'));
  assert.ok(md.includes('empty-catch'));
  assert.ok(/candidate to verify/.test(md));
});

test('non-code files are ignored for code metrics', () => {
  const r = analyze([
    { path: 'README.md', content: '# hi\nlots\nof\nlines' },
    { path: 'a.js', content: 'const x = 1;' }
  ]);
  assert.strictEqual(r.files, 1);
  assert.strictEqual(r.codeLines, 1);
});

test('languages are tallied', () => {
  const r = analyze([
    { path: 'a.js', content: 'const x = 1;\nconst y = 2;' },
    { path: 'b.py', content: 'x = 1' }
  ]);
  assert.strictEqual(r.languages.JavaScript, 2);
  assert.strictEqual(r.languages.Python, 1);
});

test('analyze handles empty input', () => {
  const r = analyze([]);
  assert.strictEqual(r.files, 0);
  assert.strictEqual(r.score, 100);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
