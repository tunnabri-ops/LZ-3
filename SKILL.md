# LZ-3 skill — write less code, measurably

Use LZ-3 before and after writing code in any project.

## Before building a feature

Run the ladder and stop at the first rung that holds:

```bash
node src/cli.js ladder "<the task in plain words>" <project-dir>
```

1. Does it need to exist at all? If nobody asked, build nothing.
2. Is it already in the codebase? The ladder lists name matches — reuse or
   extend instead of writing a parallel version.
3. Does the platform do it natively? (`<input type="date">`, `<dialog>`,
   `crypto.randomUUID()`, `structuredClone()`, `Intl.*`, …)
4. Is an installed dependency already covering it? Check `package.json`
   before adding anything.
5. Can it be a few lines at the call site? Inline single-use code; extract
   when the second caller appears.
6. Only then build the minimum that works — with one test for risky logic.

Never cut validation, error handling, security or accessibility to save
lines. Small because necessary, not golfed.

## After writing code

```bash
node src/cli.js audit <project-dir>          # lean score + findings
node src/cli.js debt <project-dir>           # deferred-work ledger
```

Act on high-severity findings first (empty catches). Treat every finding as
a candidate to verify, not proof — public APIs and dynamic dispatch are
invisible to a static scan. Mark deliberate shortcuts with a
`shortcut: <why, and when to revisit>` comment so the debt ledger finds them.

## MCP

`node src/cli.js mcp` exposes `lz3_audit`, `lz3_ladder`, `lz3_debt` and
`lz3_report` over stdio for MCP-capable agents.
