'use strict';
/*
 * LZ-3 core — over-engineering auditor.
 * Pure functions over a file list [{path, content}]; runs in Node and in
 * the browser (global LZ3). Zero dependencies.
 *
 * Every finding is a *candidate* for deletion or simplification, never a
 * proof: dynamic dispatch, public APIs and reflection are invisible to a
 * static scan. The report says so, and so should you.
 */

const CODE_EXT = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript',
  ts: 'TypeScript', tsx: 'TypeScript', py: 'Python', rb: 'Ruby', go: 'Go',
  rs: 'Rust', java: 'Java', php: 'PHP', cs: 'C#', c: 'C', h: 'C',
  cpp: 'C++', cc: 'C++', swift: 'Swift', kt: 'Kotlin', sh: 'Shell',
  html: 'HTML', css: 'CSS', vue: 'Vue', svelte: 'Svelte'
};

// Dependencies whose common use is covered by the platform today.
// Key: package name. Value: what to reach for instead.
const NATIVE_SWAPS = {
  'moment': 'Intl.DateTimeFormat + plain Date arithmetic',
  'left-pad': 'String.prototype.padStart',
  'is-odd': 'n % 2 !== 0',
  'is-even': 'n % 2 === 0',
  'uuid': 'crypto.randomUUID()',
  'node-fetch': 'the global fetch() (Node 18+, every browser)',
  'request': 'the global fetch()',
  'underscore': 'native Array/Object methods',
  'array-unique': 'new Set(arr)',
  'object-assign': 'Object.assign / object spread',
  'deep-equal': 'node:assert deepStrictEqual, or a 5-line recursive check',
  'mkdirp': 'fs.mkdirSync(dir, { recursive: true })',
  'rimraf': 'fs.rmSync(path, { recursive: true, force: true })',
  'querystring': 'URLSearchParams',
  'slugify': 'normalize + a one-line replace, if ASCII slugs are enough'
};

// Task keywords -> a platform feature that may already solve it.
const NATIVE_HINTS = [
  [/date ?picker|calendar/i, '<input type="date"> — the browser ships the calendar'],
  [/time ?picker/i, '<input type="time">'],
  [/colou?r ?picker/i, '<input type="color">'],
  [/modal|dialog|popup/i, 'the native <dialog> element (showModal, Esc, backdrop)'],
  [/accordion|collapsible|expandable/i, '<details>/<summary> — no JavaScript needed'],
  [/progress bar/i, 'the native <progress> element'],
  [/uuid|unique id|random id/i, 'crypto.randomUUID()'],
  [/debounce/i, 'a 4-line setTimeout closure — no package needed'],
  [/throttle/i, 'a timestamp check in 3 lines — no package needed'],
  [/deep ?clone|clone object/i, 'structuredClone()'],
  [/group ?by/i, 'Object.groupBy() / Map.groupBy()'],
  [/unique|dedupe|deduplicate/i, 'new Set(arr)'],
  [/format (date|time)/i, 'Intl.DateTimeFormat'],
  [/format (currency|money|number)/i, 'Intl.NumberFormat'],
  [/plural/i, 'Intl.PluralRules'],
  [/relative time|time ago/i, 'Intl.RelativeTimeFormat'],
  [/http|fetch|api call|request/i, 'the global fetch()'],
  [/clipboard|copy to/i, 'navigator.clipboard.writeText()'],
  [/file upload|upload file/i, '<input type="file"> + FormData'],
  [/drag and drop|draggable/i, 'native HTML drag-and-drop events, or pointer events for lists'],
  [/tooltip/i, 'the title attribute, or CSS :hover — check what you actually need'],
  [/sort(ing)? (a )?(list|array|table)/i, 'Array.prototype.sort with a comparator'],
  [/search|filter/i, 'Array.prototype.filter + includes(), until data outgrows it'],
  [/slug/i, 'normalize("NFD") + one replace'],
  [/shuffle/i, 'Fisher–Yates in 4 lines'],
  [/csv/i, 'split lines + split commas only if quoting is impossible; otherwise a real parser earns its place'],
  [/cache|caching/i, 'a Map with a size cap, until eviction policy actually matters'],
  [/queue/i, 'an array with push/shift, until concurrency control matters'],
  [/state (management|store)/i, 'plain module state + subscribers, until many writers appear'],
  [/router|routing/i, 'the History API + a route table object, for a handful of routes'],
  [/animation|animate/i, 'CSS transitions / the Web Animations API (element.animate)'],
  [/chart|graph/i, 'inline SVG generated from the data — often 30 lines, no library'],
  [/validation|validate/i, 'built-in constraint validation (required, type, pattern) first']
];

function extOf(path) {
  const m = /\.([a-z0-9]+)$/i.exec(path || '');
  return m ? m[1].toLowerCase() : '';
}
function isCode(path) { return Object.prototype.hasOwnProperty.call(CODE_EXT, extOf(path)); }
function linesOf(content) { return String(content == null ? '' : content).split(/\r?\n/); }

function countLines(content) {
  let code = 0, comment = 0, blank = 0;
  for (const raw of linesOf(content)) {
    const t = raw.trim();
    if (!t) blank++;
    else if (/^(\/\/|#|\/\*|\*|<!--)/.test(t)) comment++;
    else code++;
  }
  return { code, comment, blank, total: code + comment + blank };
}

// Remove string/comment contents so brace counting is not fooled by them.
function scrub(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
      m => m.replace(/[^\n]/g, ' '));
}

function wordCount(corpus, name) {
  const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
  const m = corpus.match(re);
  return m ? m.length : 0;
}

// --- function extraction (JS/TS + Python, deliberately approximate) -------
function extractFunctions(file) {
  const out = [];
  const ext = extOf(file.path);
  const src = String(file.content || '');
  const clean = scrub(src);
  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'].includes(ext)) {
    const re = /(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{|(?:^|\n)\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=>{]+)?=>\s*\{/g;
    let m;
    while ((m = re.exec(clean)) !== null) {
      const name = m[1] || m[2];
      const open = clean.indexOf('{', m.index + m[0].length - 1);
      let depth = 0, end = open;
      for (let i = open; i < clean.length; i++) {
        if (clean[i] === '{') depth++;
        else if (clean[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
      }
      const body = clean.slice(open + 1, end);
      const startLine = clean.slice(0, m.index).split('\n').length;
      const bodyLines = body.split('\n').filter(l => l.trim()).length;
      const single = body.trim().replace(/\s+/g, ' ');
      const wrapper = /^return\s+[A-Za-z_$][\w$.]*\s*\(.*\);?$/.test(single);
      out.push({ name, path: file.path, line: startLine, bodyLines, wrapper });
    }
  } else if (ext === 'py') {
    const ls = linesOf(src);
    for (let i = 0; i < ls.length; i++) {
      const m = /^(\s*)def\s+([A-Za-z_]\w*)\s*\(/.exec(ls[i]);
      if (!m) continue;
      const indent = m[1].length;
      let bodyLines = 0, last = '';
      for (let j = i + 1; j < ls.length; j++) {
        if (!ls[j].trim()) continue;
        const ind = /^\s*/.exec(ls[j])[0].length;
        if (ind <= indent) break;
        bodyLines++; last = ls[j].trim();
      }
      out.push({
        name: m[2], path: file.path, line: i + 1, bodyLines,
        wrapper: bodyLines === 1 && /^return\s+[\w.]+\s*\(.*\)$/.test(last)
      });
    }
  }
  return out;
}

function extractExports(file) {
  const out = [];
  const src = String(file.content || '');
  let m;
  const re1 = /export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g;
  while ((m = re1.exec(src)) !== null) out.push(m[1]);
  const re2 = /export\s*\{([^}]+)\}/g;
  while ((m = re2.exec(src)) !== null) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) out.push(name);
    }
  }
  return [...new Set(out)];
}

// --- debt ledger -----------------------------------------------------------
const DEBT_RE = /\b(TODO|FIXME|HACK|XXX)\b[:\s-]*(.*)|\b(shortcut|debt)\s*:\s*(.*)/i;
function harvestDebt(files) {
  const debt = [];
  for (const f of files) {
    if (!isCode(f.path) && !/\.(md|txt)$/i.test(f.path)) continue;
    linesOf(f.content).forEach((line, i) => {
      const m = DEBT_RE.exec(line);
      if (m && /(\/\/|#|\/\*|<!--)/.test(line.slice(0, m.index + 1))) {
        debt.push({ path: f.path, line: i + 1, kind: (m[1] || m[3]).toUpperCase(), note: (m[2] || m[4] || '').trim().slice(0, 160) });
      }
    });
  }
  return debt;
}

// --- duplicate blocks ------------------------------------------------------
function findDuplicates(files, windowSize) {
  const win = windowSize || 6;
  const map = new Map();
  for (const f of files) {
    if (!isCode(f.path)) continue;
    const norm = linesOf(f.content).map(l => l.trim().replace(/\s+/g, ''));
    for (let i = 0; i + win <= norm.length; i++) {
      const slice = norm.slice(i, i + win);
      const substantive = slice.filter(l => l.length >= 4 && !/^[{}()[\];,]+$/.test(l)).length;
      if (substantive < Math.ceil(win * 2 / 3)) continue;
      const key = slice.join('\n');
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ path: f.path, line: i + 1 });
    }
  }
  const groups = [];
  const claimed = new Set();
  const sorted = [...map.entries()].filter(([, v]) => v.length > 1)
    .sort((a, b) => b[1].length - a[1].length);
  for (const [, places] of sorted) {
    // skip groups that are just the tail of an already-reported block
    const fresh = places.filter(p => !claimed.has(p.path + ':' + p.line));
    if (fresh.length < 2) continue;
    for (const p of places) for (let k = 0; k < win; k++) claimed.add(p.path + ':' + (p.line + k));
    groups.push({ lines: win, places, removable: (places.length - 1) * win });
  }
  return groups;
}

// --- main audit ------------------------------------------------------------
function analyze(files, options) {
  const opts = Object.assign({ longFunction: 60, longFile: 500, deepNesting: 6, dupWindow: 6 }, options || {});
  const code = files.filter(f => isCode(f.path));
  const corpus = code.map(f => String(f.content || '')).join('\n');
  const findings = [];
  const add = (kind, severity, path, line, message, removable) =>
    findings.push({ kind, severity, path: path || '', line: line || 0, message, removable: removable || 0 });

  const languages = {};
  let totalCode = 0, totalComment = 0, totalBlank = 0;
  const fileStats = code.map(f => {
    const c = countLines(f.content);
    totalCode += c.code; totalComment += c.comment; totalBlank += c.blank;
    const lang = CODE_EXT[extOf(f.path)];
    languages[lang] = (languages[lang] || 0) + c.code;
    if (c.code > opts.longFile) {
      add('long-file', 'medium', f.path, 1,
        `${c.code} code lines in one file — it probably holds more than one job. Split by responsibility, or delete what is dead first.`);
    }
    // deep nesting by indentation (tabs count as one level)
    let maxDepth = 0, maxLine = 0;
    linesOf(f.content).forEach((l, i) => {
      if (!l.trim()) return;
      const ind = /^\s*/.exec(l)[0].replace(/\t/g, '  ').length;
      const depth = Math.floor(ind / 2);
      if (depth > maxDepth) { maxDepth = depth; maxLine = i + 1; }
    });
    if (maxDepth > opts.deepNesting) {
      add('deep-nesting', 'medium', f.path, maxLine,
        `Indentation reaches ~${maxDepth} levels. Guard clauses / early returns usually flatten this without new abstractions.`);
    }
    // commented-out code
    let run = 0, runStart = 0;
    const flush = () => {
      if (run >= 3) add('commented-code', 'low', f.path, runStart,
        `${run} consecutive commented-out code lines. Version control remembers; the file does not have to.`, run);
      run = 0;
    };
    linesOf(f.content).forEach((l, i) => {
      const t = l.trim();
      const looksCode = /^(\/\/|#)/.test(t) && /[;={}()]/.test(t) &&
        /\b(function|return|if|for|while|const|let|var|def|class|import)\b/.test(t);
      if (looksCode) { if (!run) runStart = i + 1; run++; } else flush();
    });
    flush();
    // empty catch
    const ec = /catch\s*(\([^)]*\))?\s*\{\s*\}/g;
    let m;
    const clean = scrub(f.content);
    while ((m = ec.exec(clean)) !== null) {
      add('empty-catch', 'high', f.path, clean.slice(0, m.index).split('\n').length,
        'Empty catch swallows the error silently. Handle it, log it, or let it throw — silence is the one wrong option.');
    }
    return { path: f.path, ...c };
  });

  // functions: long, single-use, wrappers
  const functions = [];
  for (const f of code) functions.push(...extractFunctions(f));
  for (const fn of functions) {
    const refs = wordCount(corpus, fn.name);
    fn.refs = refs;
    if (fn.bodyLines > opts.longFunction) {
      add('long-function', 'medium', fn.path, fn.line,
        `${fn.name}() runs ${fn.bodyLines} lines. Extract only the parts with names of their own; do not slice it mechanically.`);
    }
    if (fn.wrapper && refs <= 3) {
      add('wrapper', 'low', fn.path, fn.line,
        `${fn.name}() only forwards to another call and is used ${Math.max(refs - 1, 0)} time(s). Call the inner function directly.`,
        fn.bodyLines + 2);
    } else if (refs <= 2 && fn.bodyLines >= 3 && !/^(main|init|setup|run|test)/i.test(fn.name)) {
      add('single-use', 'low', fn.path, fn.line,
        `${fn.name}() is called at most once. Inlining it at the call site removes a name the reader must chase — unless it marks a real boundary.`);
    }
  }

  // dead exports
  const deadExports = [];
  for (const f of code) {
    for (const name of extractExports(f)) {
      const refs = wordCount(corpus, name);
      // definition + the export statement itself account for ~2 mentions
      if (refs <= 2) {
        deadExports.push({ name, path: f.path });
        add('dead-export', 'medium', f.path, 0,
          `Exported ${name} is never referenced elsewhere in the scanned files. If it is public API, keep it and say so; otherwise delete it.`);
      }
    }
  }

  // duplicates
  const duplicates = findDuplicates(code, opts.dupWindow);
  for (const d of duplicates.slice(0, 20)) {
    add('duplicate', 'medium', d.places[0].path, d.places[0].line,
      `${d.lines}-line block repeated ${d.places.length} times (${d.places.map(p => p.path + ':' + p.line).join(', ')}). One copy plus a call removes ~${d.removable} lines.`,
      d.removable);
  }

  // dependencies
  const unusedDeps = [], swaps = [];
  const pkgFile = files.find(f => /(^|\/)package\.json$/.test(f.path));
  if (pkgFile) {
    let pkg = null;
    try { pkg = JSON.parse(pkgFile.content); } catch (e) { /* reported below */ }
    if (!pkg) add('bad-package-json', 'high', pkgFile.path, 0, 'package.json does not parse as JSON.');
    else {
      const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
      for (const dep of Object.keys(deps)) {
        const used = new RegExp("(from\\s+['\"]|require\\(\\s*['\"]|import\\s+['\"])" +
          dep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "(/|['\"])").test(corpus) ||
          new RegExp('["\']' + dep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '["\']').test(
            String(pkg.scripts ? JSON.stringify(pkg.scripts) : ''));
        if (!used) {
          unusedDeps.push(dep);
          add('unused-dependency', 'medium', pkgFile.path, 0,
            `Dependency "${dep}" is never imported in the scanned files. Remove it, or note where it is used.`);
        }
        if (NATIVE_SWAPS[dep]) {
          swaps.push({ dep, instead: NATIVE_SWAPS[dep] });
          add('native-swap', 'low', pkgFile.path, 0,
            `"${dep}" is covered by the platform now: ${NATIVE_SWAPS[dep]}.`);
        }
      }
    }
  }

  const debt = harvestDebt(files);
  if (debt.length) {
    add('debt', 'low', '', 0,
      `${debt.length} deferred-work marker(s) (TODO/FIXME/shortcut…) in the code. Run the debt command for the ledger.`);
  }

  const removableLines = findings.reduce((s, f) => s + (f.removable || 0), 0);
  // score: deductions capped per category so one sin cannot zero the repo
  const caps = { 'empty-catch': 15, 'dead-export': 15, 'duplicate': 15, 'unused-dependency': 12,
    'long-function': 10, 'long-file': 8, 'deep-nesting': 8, 'wrapper': 6, 'single-use': 6,
    'commented-code': 5, 'native-swap': 5, 'debt': 5, 'bad-package-json': 10 };
  const per = { high: 5, medium: 3, low: 1 };
  const spent = {};
  for (const f of findings) {
    const cap = caps[f.kind] != null ? caps[f.kind] : 5;
    spent[f.kind] = Math.min(cap, (spent[f.kind] || 0) + (per[f.severity] || 1));
  }
  const deduction = Object.values(spent).reduce((a, b) => a + b, 0);
  const score = Math.max(0, Math.min(100, 100 - deduction));
  const grade = score >= 90 ? 'lean' : score >= 75 ? 'mostly lean' : score >= 55 ? 'carrying weight' : 'bloated';
  const sevRank = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || (b.removable - a.removable));

  return {
    files: code.length, totalFiles: files.length,
    codeLines: totalCode, commentLines: totalComment, blankLines: totalBlank,
    languages, fileStats: fileStats.sort((a, b) => b.code - a.code),
    functions: functions.length,
    findings, debt, duplicates, deadExports, unusedDeps, swaps,
    removableLines, score, grade,
    verdict: findings.length === 0
      ? 'Nothing to cut found by static scan. Ship it.'
      : `Start with the ${findings[0].severity}-severity ${findings[0].kind} finding` +
        (findings[0].path ? ` in ${findings[0].path}` : '') +
        `. Roughly ${removableLines} line(s) look removable; verify each before deleting.`
  };
}

// --- the ladder: before writing new code -----------------------------------
function ladder(task, files) {
  const text = String(task || '').trim();
  const tokens = [...new Set(text.toLowerCase().split(/[^a-z0-9]+/)
    .filter(w => w.length > 2 && !['the', 'and', 'for', 'with', 'add', 'make', 'build', 'create', 'new', 'page', 'feature'].includes(w)))];
  const matches = [];
  for (const f of files || []) {
    if (!isCode(f.path)) continue;
    for (const fn of extractFunctions(f)) {
      const nameTokens = fn.name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/);
      const hit = tokens.filter(t => nameTokens.some(n => n.startsWith(t) || t.startsWith(n)));
      if (hit.length) matches.push({ name: fn.name, path: fn.path, line: fn.line, matched: hit });
    }
    const base = f.path.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
    if (tokens.some(t => base.includes(t))) matches.push({ name: '(file) ' + f.path, path: f.path, line: 1, matched: tokens.filter(t => base.includes(t)) });
  }
  let nativeHint = null;
  for (const [re, hint] of NATIVE_HINTS) if (re.test(text)) { nativeHint = hint; break; }

  const steps = [
    { rung: 1, question: 'Does this need to exist at all?', answer: 'Only you can answer this. If nobody asked for it, the leanest implementation is none.' },
    { rung: 2, question: 'Is it already in this codebase?', answer: matches.length
        ? 'Possibly — see matches below. Reuse or extend before writing a parallel version.'
        : 'No name match found in the scanned files (a name search, not proof of absence).' },
    { rung: 3, question: 'Does the platform already do it?', answer: nativeHint || 'No known native shortcut matched this task wording.' },
    { rung: 4, question: 'Is an installed dependency already covering it?', answer: 'Check package.json before adding anything new; a new dependency is a permanent tax.' },
    { rung: 5, question: 'Can it be a few lines at the call site?', answer: 'If it is used once, inline it. Extract a function when the second caller appears, not before.' },
    { rung: 6, question: 'Then build the minimum that works.', answer: 'Smallest correct version, one test for the risky logic, and never cut validation, error handling, security or accessibility to save lines.' }
  ];
  const recommendation = matches.length
    ? `Stop at rung 2: look at ${matches[0].name} in ${matches[0].path} first.`
    : nativeHint
      ? `Stop at rung 3: ${nativeHint}.`
      : 'No shortcut found — build the minimum (rung 6), and keep it that way.';
  return { task: text, tokens, matches: matches.slice(0, 10), nativeHint, steps, recommendation };
}

function renderMarkdown(report, title) {
  const L = [];
  L.push('# ' + (title || 'LZ-3 audit'), '');
  L.push(`**Lean score: ${report.score}/100 (${report.grade})** — ${report.files} code files, ` +
    `${report.codeLines} code lines, ~${report.removableLines} removable.`, '');
  L.push('> ' + report.verdict, '');
  const langs = Object.entries(report.languages).sort((a, b) => b[1] - a[1]);
  if (langs.length) L.push('Languages: ' + langs.map(([k, v]) => `${k} ${v}`).join(' · '), '');
  if (report.findings.length) {
    L.push('## Findings', '', '| Severity | Kind | Where | What |', '|---|---|---|---|');
    for (const f of report.findings) {
      L.push(`| ${f.severity} | ${f.kind} | ${f.path ? f.path + (f.line ? ':' + f.line : '') : '—'} | ${f.message.replace(/\|/g, '\\|')} |`);
    }
    L.push('');
  }
  if (report.debt.length) {
    L.push('## Debt ledger', '');
    for (const d of report.debt) L.push(`- ${d.kind} ${d.path}:${d.line}${d.note ? ' — ' + d.note : ''}`);
    L.push('');
  }
  L.push('_Static scan: every finding is a candidate to verify, not proof. Public APIs and dynamic dispatch are invisible here._');
  return L.join('\n') + '\n';
}

const api = { analyze, ladder, harvestDebt, findDuplicates, extractFunctions, extractExports, countLines, renderMarkdown, NATIVE_SWAPS, NATIVE_HINTS, CODE_EXT };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.LZ3 = api;
