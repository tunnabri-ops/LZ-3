# LZ-3 — measure the code you could delete

The best code is the code that never had to exist. LZ-3 turns that idea into
numbers: point it at a project and it reports what looks deletable, what is
duplicated, which dependencies the platform made unnecessary, and a single
**lean score** you can watch over time. Before you build something new, its
**ladder** asks the six questions that stop over-engineering at the door.

Zero dependencies. Node ≥ 18 for the CLI; the web studio runs entirely in
your browser. Nothing is uploaded anywhere.

## Quick start

```bash
git clone https://github.com/tunnabri-ops/LZ-3.git
cd LZ-3

node src/cli.js audit /path/to/your/project     # lean score + ranked findings
node src/cli.js audit . --json                  # machine-readable
node src/cli.js audit . --md report.md          # Markdown report for a PR
node src/cli.js audit . --fail-under 70         # CI gate (exit 1 below 70)
node src/cli.js debt /path/to/your/project      # TODO/FIXME/shortcut ledger
node src/cli.js ladder "add a date picker" .    # before writing new code
node src/cli.js serve                           # web studio on :4173
npm test                                        # 22 tests
```

Try it on the deliberately bloated sample:

```bash
node src/cli.js audit examples
```

## What the audit finds

| Finding | What it means |
|---|---|
| `dead-export` | Exported name never referenced elsewhere in the scan |
| `duplicate` | A 6-line block repeated verbatim — one copy plus a call |
| `wrapper` / `single-use` | A function that only forwards, or is called at most once |
| `unused-dependency` | In `package.json`, never imported |
| `native-swap` | A dependency the platform covers now (`left-pad` → `padStart`, `uuid` → `crypto.randomUUID()`, …) |
| `long-file` / `long-function` / `deep-nesting` | Places carrying more than one job |
| `commented-code` | Commented-out code — version control remembers |
| `empty-catch` | Errors swallowed silently (high severity) |
| `debt` | Count of TODO/FIXME/HACK/`shortcut:` markers |

Findings are ranked by severity, deductions are capped per category so one
sin cannot zero the score, and removable lines are estimated conservatively
(duplicate copies, commented code, wrapper bodies).

## The ladder

```text
$ node src/cli.js ladder "add a date picker to the form" .
1. Does this need to exist at all?
2. Is it already in this codebase?        ← name matches are listed
3. Does the platform already do it?       ← <input type="date">
4. Is an installed dependency covering it?
5. Can it be a few lines at the call site?
6. Then build the minimum that works.
Recommendation: Stop at rung 3: <input type="date"> — the browser ships the calendar.
```

Thirty-plus native hints are built in (dialogs, accordions, `structuredClone`,
`Object.groupBy`, `Intl` formatting, clipboard, and more), and the codebase
search matches task words against your function and file names.

## Web studio

`node src/cli.js serve`, then open <http://localhost:4173>. Pick a project
folder or paste a file; the same core engine runs locally in the page.
Includes a bloated sample so you can see a report in one click, plus the
ladder checker.

## For coding agents (MCP)

```bash
node src/cli.js mcp
```

Stdio MCP server with four tools: `lz3_audit`, `lz3_ladder`, `lz3_debt`,
`lz3_report`. Point your agent at it and it can check the ladder before
writing code and audit the result afterwards. See [SKILL.md](SKILL.md).

## Honest limits

- This is a **static scan**, not a proof. Every finding is a candidate to
  verify before deleting: public APIs, dynamic dispatch, reflection, string
  references and framework conventions are invisible here, and test/sample
  code that *contains* example snippets will be flagged for them.
- Function extraction covers JavaScript/TypeScript and Python properly;
  other languages get line metrics, nesting, duplicates and debt only.
- The ladder's codebase search matches names, not behaviour — "no match" is
  not proof the feature does not exist.
- The lean score is a trend line for one codebase over time, not a grade to
  compare across projects. Chasing 100 by deleting validation, error
  handling, security or accessibility is exactly the wrong move.

## Layout

```text
src/lz3.js     core engine (Node + browser, pure functions)
src/cli.js     audit / debt / ladder / serve / mcp commands
src/mcp.js     MCP stdio server (4 tools)
web/index.html web studio
examples/      deliberately bloated sample
test/          22 automated tests
```

## License

MIT. Inspired by [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)
— an original implementation of the "write less code" idea as a measuring
tool; no code, text or assets were copied.
