# Walkthrough Agent — Project Plan

> An agentic MCP server that reads your app's source code and autonomously navigates it in a browser, generating dummy data and narrating what it does.

---

## Problem Statement

When you build a new page or feature, you shouldn't have to manually figure out what inputs to enter, what order to click things, or how to navigate the flow. The Walkthrough Agent does that thinking for you — it reads your code, understands the page, generates valid dummy data, and drives a browser through the happy path while narrating every step.

---

## Core Workflow

```
Developer runs agent
       ↓
Agent reads source folder (or live DOM if no --folder) → understands page structure
       ↓
Gemini API generates contextually valid dummy inputs
       ↓
Playwright opens localhost URL + fills inputs + navigates
       ↓
On validation error → extract error from DOM → Gemini corrects inputs → retry (up to 3x)
       ↓
Output: terminal narration + screenshots + markdown report + Playwright trace
```

---

## Architecture

### Stack

| Layer | Technology |
|---|---|
| LLM (orchestrator + reasoning) | Gemini API (`gemini-2.0-flash`, free tier) |
| MCP server | Node.js + `@modelcontextprotocol/sdk` |
| Browser automation | Playwright |
| Language | TypeScript |
| MCP host | Gemini CLI |

### MCP Tools Exposed (public surface)

| Tool | Input | Output | Notes |
|---|---|---|---|
| `analyze_page` | `{ folder_path?: string, url?: string, entry?: string }` | `PageAnalysis` | If `folder_path` omitted, `url` required — DOM-only mode |
| `generate_inputs` | `{ analysis: PageAnalysis }` | `InputMap` | Throws `GeminiQuotaError` / `GeminiParseError` on API failure |
| `run_walkthrough` | `{ url: string, inputs: InputMap, max_retries?: number }` | `WalkthroughSession` | Default `max_retries: 3`; logs failures, does not abort |
| `generate_report` | `{ session: WalkthroughSession }` | `{ reportPath: string }` | Writes `report.md` to run directory |

`capture_state` is **internal** — called by `run_walkthrough`, not exposed as a public MCP tool.

### Tool Orchestration (caller sequence)

```
1. analyze_page({ folder_path, url?, entry? })
     → PageAnalysis

2. generate_inputs({ analysis: PageAnalysis })
     → InputMap

3. run_walkthrough({ url, inputs: InputMap, max_retries: 3 })
     → WalkthroughSession

4. generate_report({ session: WalkthroughSession })
     → { reportPath }
```

### Data Shapes

```typescript
interface PageAnalysis {
  entryFile: string;
  elements: FormElement[];
  validationRules: ValidationRule[];
  states: string[];
  routes: string[];
}

interface FormElement {
  id: string;          // DOM id, or label-slug fallback (e.g. "confirm-password")
  type: "text" | "email" | "password" | "select" | "checkbox" | "radio" | "submit" | "other";
  label: string;
  required: boolean;
  placeholder?: string;
  options?: string[];
}

interface ValidationRule {
  fieldId: string;
  rule: string;        // e.g. "min 8 chars", "must match email field"
}

interface InputMap {
  [fieldId: string]: string | boolean;
}

interface WalkthroughSession {
  url: string;
  runDir: string;       // absolute path: /output/run-<YYYY-MM-DD-HHmmss>
  steps: WalkthroughStep[];
  screenshots: string[]; // absolute paths
  errors: WalkthroughError[];
  retries: RetryAttempt[];
  traceFile: string;    // absolute path to trace.zip
  reportFile: string;   // absolute path to report.md
}

interface WalkthroughStep {
  index: number;
  action: string;       // e.g. "Fill email field"
  screenshot: string;   // absolute path
}

interface WalkthroughError {
  step: number;
  message: string;
  selector: string;
  fieldId: string;      // resolved from selector before retry prompt is built
  // Error extraction priority:
  //   1. aria-live regions ([role="alert"], [aria-live])
  //   2. Form-adjacent error elements (.error, aria-describedby targets)
  //   3. Full form element as fallback
}

interface RetryAttempt {
  attempt: number;
  originalInputs: InputMap;
  errorMessages: string[];
  correctedInputs: InputMap;
  outcome: "success" | "failure";
}
```

---

## Project Structure

```
/walkthrough-agent
  /src
    server.ts              ← MCP server entry + tool registration
    gemini.ts              ← shared Gemini API client
    types.ts               ← shared TypeScript interfaces (paste Data Shapes here)
    run.ts                 ← standalone CLI entry point
    /tools
      analyze.ts           ← folder reader + Gemini code analysis
      generate.ts          ← dummy input generation
      walkthrough.ts       ← Playwright automation + retry logic
      capture.ts           ← screenshot + DOM snapshot (internal)
      report.ts            ← markdown report + trace/screenshot handling
    /prompts
      analyze.ts           ← prompt templates for page analysis
      generate.ts          ← prompt templates for input generation
  /output                  ← screenshots, traces, reports land here (gitignored)
  package.json             ← bin: { "walkthrough-agent": "./dist/run.js" }
  tsconfig.json
  gemini-cli.json          ← MCP server config for Gemini CLI (min version: TBD — verify in Phase 3)
  .env.example
  README.md
```

---

## Key Design Decisions

### 1. Static analysis + live DOM combined
`analyze_page` reads the source folder AND takes a live DOM snapshot via Playwright. Gemini API reasons over both — source gives intent, DOM gives runtime reality. When `--folder` is omitted, DOM-only mode: `analyze_page` internally spawns Playwright, captures the snapshot, closes the browser. Caller does not manage the browser instance.

### 2. Entry file inference
The agent scans the folder and picks the most likely entry point (`index.html`, `page.tsx`, `App.vue`, `index.js`, etc.) and tells the developer what it chose. Override via `--entry` flag.

### 3. Retry loop
On validation error after form submission: extract error text from DOM (aria-live regions first, then form-adjacent error elements, then full form as fallback) → resolve DOM selector to `fieldId` → send error + original inputs to Gemini API → get corrected `InputMap`. Max 3 retries. On final failure, log to `WalkthroughSession.errors` and continue to report — run does not abort.

### 4. Gemini API does double duty
Used both as MCP orchestrator (via Gemini CLI) and as the reasoning engine inside `analyze_page` and `generate_inputs`. Keeps the stack on free tier. Expected call count per run: 2-3 (analysis + generation + optional retry). Verify free-tier rate limits support 10 test runs/day before Phase 1.

### 5. Standalone mode built early
`node run.ts --url http://localhost:3000 --folder ./src/app/dashboard` bypasses the MCP layer entirely. Built in Phase 1.5 (after core reasoning, before Playwright). Phase 1.5 output: prints `InputMap` to stdout. Full browser walkthrough available after Phase 2.

---

## v1 Scope

### In scope
- Single page walkthrough (one URL)
- Public pages only (no auth)
- Framework-agnostic (reads any source; DOM-only fallback when no `--folder`)
- Whole folder / route directory as input
- Retry on validation errors (up to 3x)
- Output: terminal narration, screenshots per step, markdown report, Playwright trace

### Out of scope (v2+)
- Multi-page navigation chaining
- Auth-gated pages — no structural decisions in v1 should preclude a `--session-cookie` flag later
- File upload fields
- OTP / email verification mid-flow
- Auto dev-server spin-up
- CI/CD PR report action (npm publish Action is v1; PR comment Action is v2)
- Negative test case generation (invalid inputs to verify form rejections)

---

## Output Artifacts (per run)

All paths in `WalkthroughSession` are absolute.

```
/output/run-2026-01-15-143022/         ← runDir
  report.md                            ← walkthrough narrative (see Report Schema below)
  trace.zip                            ← Playwright trace (open at trace.playwright.dev)
  /screenshots/
    01-page-load.png
    02-fill-<fieldId>.png              ← one per field filled
    03-submit.png
    04-result.png
    05-retry-1.png                     ← one per retry attempt (if any)
```

### Report Schema (`report.md`)

```markdown
# Walkthrough Report — <url>
Generated: <timestamp>

## Summary
<one paragraph: what page, what inputs were generated, outcome>

## Steps
| # | Action | Screenshot |
|---|--------|-----------|
| 1 | Page loaded | [01-page-load.png](...) |
| 2 | Fill email → alex.morgan@testmail.dev | [02-fill-email.png](...) |
...

## Errors & Retries
<if any: error text, retry attempt, corrected value>

## Output Files
- Trace: trace.zip (open at trace.playwright.dev)
- Screenshots: /screenshots/
```

---

## Gaps & Mitigations

| Gap | Risk | Mitigation |
|---|---|---|
| Static code ≠ runtime behavior | Agent misses dynamic states | Combine file analysis with live DOM snapshot |
| Entry file ambiguity | Agent reads wrong file | Infer + announce chosen file, support `--entry` override |
| Dependent fields (dropdown chains) | Invalid input sequence | Gemini API prompt instructs sequential field awareness |
| Validation constraints only visible at runtime | Wrong dummy data generated | Retry loop captures error text, resolves to fieldId, corrects |
| Gemini CLI MCP stability | Flaky tool call orchestration | Standalone mode for all dev/testing; MCP is the showcase layer |
| No running dev server | Playwright has nothing to browse | Clear precondition error surfaced early |
| Gemini API free-tier quota | Rate limit hit during demo | Verify 10 runs/day fits before Phase 1; fallback: `--api-key` flag |
| `FormElement.id` collision when no DOM id | Mismatch between analyze + walkthrough | Use label-slug key generation (e.g. `confirm-password`) |

---

## Build Order

### Pre-Phase-1 — Verification gate
- Confirm Gemini API free tier supports ~10 walkthrough runs/day (2-3 API calls each)
- If not viable, design `--api-key` paid-tier escape hatch before writing any code

### Phase 1 — Core reasoning (no browser)
1. `gemini.ts` — shared Gemini API client, verify free tier works
2. `analyze.ts` — folder reader + Gemini API analysis → `PageAnalysis`
3. `generate.ts` — `PageAnalysis` → `InputMap` with contextually valid dummy data
4. Unit test both tools against a hardcoded form fixture

### Phase 1.5 — Standalone mode (proves the loop, no Playwright yet)
5. `run.ts` — CLI entry: `node run.ts --url <url> --folder <path>` → reads folder, calls Gemini API analysis + generation, prints `InputMap` to stdout. No browser. Success criterion: valid `InputMap` printed for a test page.

### Phase 2 — Browser automation
6. `walkthrough.ts` — Playwright fills inputs from `InputMap`, submits, captures state
7. Retry loop: extract DOM errors (aria-live → form-adjacent → full form), resolve selector → fieldId, send to Gemini API, regenerate corrected inputs, max 3 retries
8. `capture.ts` — screenshot + DOM snapshot (internal utility)
9. End-to-end test on a real localhost signup page

### Phase 3 — Output + MCP wiring
10. `report.ts` — generates `report.md` from `WalkthroughSession` (see Report Schema)
11. `server.ts` — registers `analyze_page`, `generate_inputs`, `run_walkthrough`, `generate_report` as MCP tools
12. `gemini-cli.json` — MCP server config; pin minimum Gemini CLI version here
13. Smoke test: verify `gemini-cli.json` registers correctly with Gemini CLI before further MCP work
14. End-to-end test via Gemini CLI as host

### Phase 4 — Polish + Launch
15. README with setup instructions + demo GIF (make the markdown report the hero)
16. `.env.example` with `GEMINI_API_KEY`
17. `package.json`: `bin: { "walkthrough-agent": "./dist/run.js" }`, `build` script (`tsc`), `prepublishOnly: npm run build`
18. GitHub Actions: publish to npm on `v*` tag push (v1 CI; distinct from v2 PR report Action)

---

## Example Terminal Output

```
Analyzing /src/app/signup ...
   Entry file: page.tsx
   Found: email field, password field, confirm password, submit button
   Validation rules: email format, password min 8 chars, passwords must match

Generating inputs...
   email        → "alex.morgan@testmail.dev"
   password     → "Walkthrough#42"
   confirm      → "Walkthrough#42"

Opening http://localhost:3000/signup
   Page loaded

Filling form...
   email filled
   password filled
   confirm password filled

Submitting...
   Error detected: "Password must contain a special character"
   Retry 1/3 — correcting inputs...
   Submission successful

Screenshot saved: /output/run-.../05-result.png
Report saved:     /output/run-.../report.md
Trace saved:      /output/run-.../trace.zip
```

---

## Open Questions for v2

- Auth: ensure no v1 decisions block adding `--session-cookie <token>` flag later
- Multi-page chaining: does the agent follow links autonomously or stop at page boundary?
- Negative test cases: generate invalid inputs to verify form rejections (lightweight test generator)
- CI/CD PR report: GitHub Action attaches `report.md` as a PR comment on each push

---

## Known Concerns (from adversarial review)

Address before implementation:

1. **FormElement.id stable key** — When no DOM id exists, use label-slug (`label.toLowerCase().replace(/\s+/g, '-')`). Implement in `analyze.ts` and verify it round-trips cleanly with `run_walkthrough` selectors.
2. **Error selector → fieldId mapping** — `walkthrough.ts` must resolve `WalkthroughError.selector` → `fieldId` before constructing the retry prompt. Add a lookup map built from `PageAnalysis.elements` at session start.
3. **`analyze_page` Playwright lifecycle (DOM-only mode)** — When `folder_path` is omitted, `analyze_page` internally spawns and closes its own Playwright browser. The caller never manages a browser instance in this path.
4. **TypeScript build** — `prepublishOnly` must run `tsc` before npm publish. `dist/run.js` must exist for `npx walkthrough-agent` to work.
5. **Gemini API free-tier quota** — If 10 runs/day doesn't fit the free tier, add `--api-key` flag before any further work.
6. **Report schema** — `report.ts` must implement the Report Schema defined above. Do not improvise the structure.

---

## Dependencies

```json
{
  "dependencies": {
    "@modelcontextprotocol/sdk": "latest",
    "@google/generative-ai": "latest",
    "playwright": "latest",
    "typescript": "latest",
    "zod": "latest",
    "dotenv": "latest"
  }
}
```

---

*Last updated: June 2026 | Status: Approved*
