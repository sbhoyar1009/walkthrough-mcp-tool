#!/usr/bin/env node
import "dotenv/config";
import fs from "fs";
import path from "path";
import { analyzePageTool } from "./tools/analyze.js";
import { generateInputsTool } from "./tools/generate.js";
import { runWalkthroughTool } from "./tools/walkthrough.js";
import { generateReportTool } from "./tools/report.js";

function usage(): void {
  console.log(`
walkthrough-agent — autonomous page walkthrough

Usage:
  walkthrough-agent --url <url> [--folder <path>] [--entry <file>] [--retries <n>]
  walkthrough-agent --url <url> --analyze-only

Options:
  --url       <url>    Target page URL (required)
  --folder    <path>   Source folder to read for page analysis
  --entry     <file>   Override entry file detection
  --retries   <n>      Max retry attempts on validation error (default: 3)
  --analyze-only       Print PageAnalysis and InputMap to stdout, no browser

Examples:
  walkthrough-agent --url http://localhost:3000/signup --folder ./src/app/signup
  walkthrough-agent --url http://localhost:3000/login --analyze-only
`);
}

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i++;
      } else {
        args[key] = "true";
      }
    }
  }
  return args;
}

function makeRunDir(): { runDir: string; screenshotsDir: string } {
  const ts = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "-")
    .replace("Z", "");
  const runDir = path.resolve(`output/run-${ts}`);
  const screenshotsDir = path.join(runDir, "screenshots");
  fs.mkdirSync(screenshotsDir, { recursive: true });
  return { runDir, screenshotsDir };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (!args.url || args.help) {
    usage();
    process.exit(args.help ? 0 : 1);
  }

  const url = args.url;
  const folderPath = args.folder;
  const entry = args.entry;
  const maxRetries = parseInt(args.retries ?? "3", 10);
  const analyzeOnly = args["analyze-only"] === "true";

  console.log(`\nWalkthrough Agent`);
  console.log(`${"─".repeat(50)}`);

  // Phase 1 — Analyze
  console.log(`\nAnalyzing ${folderPath ? folderPath : url} ...`);
  const analysis = await analyzePageTool({
    folder_path: folderPath,
    url,
    entry,
  });

  console.log(`   Found: ${analysis.elements.map((e) => e.label).join(", ")}`);
  if (analysis.validationRules.length > 0) {
    console.log(
      `   Validation rules: ${analysis.validationRules.map((r) => r.rule).join(", ")}`
    );
  }

  // Phase 1 — Generate inputs
  console.log(`\nGenerating inputs...`);
  const inputs = await generateInputsTool({ analysis });

  for (const [field, value] of Object.entries(inputs)) {
    console.log(`   ${field.padEnd(20)} → ${String(value)}`);
  }

  if (analyzeOnly) {
    console.log("\n[analyze-only mode — stopping before browser automation]\n");
    console.log("PageAnalysis:", JSON.stringify(analysis, null, 2));
    console.log("\nInputMap:", JSON.stringify(inputs, null, 2));
    return;
  }

  // Phase 2 — Run walkthrough
  const { runDir, screenshotsDir } = makeRunDir();
  console.log(`\nOutput directory: ${runDir}`);

  const session = await runWalkthroughTool({
    url,
    inputs,
    analysis,
    maxRetries,
    runDir,
    screenshotsDir,
  });

  // Phase 3 — Generate report
  const { reportPath } = generateReportTool({ session });

  console.log(`\n${"─".repeat(50)}`);
  console.log(`Screenshot(s) saved: ${session.screenshots.length} files in ${screenshotsDir}`);
  console.log(`Report saved:        ${reportPath}`);
  console.log(`Trace saved:         ${session.traceFile}`);
  console.log(
    `\nOpen trace: https://trace.playwright.dev (drag ${path.basename(session.traceFile)})`
  );
}

main().catch((err) => {
  console.error("\nError:", err.message ?? err);
  process.exit(1);
});
