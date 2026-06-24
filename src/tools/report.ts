import fs from "fs";
import path from "path";
import type { WalkthroughSession } from "../types.js";

export function generateReportTool(params: {
  session: WalkthroughSession;
}): { reportPath: string } {
  const { session } = params;
  const { url, runDir, steps, errors, retries, traceFile, screenshots } = session;

  const timestamp = path.basename(runDir).replace("run-", "");

  const screenshotTable = steps
    .map((s) => {
      const relPath = path.relative(runDir, s.screenshot);
      return `| ${s.index} | ${s.action} | [screenshot](./${relPath}) |`;
    })
    .join("\n");

  const errorSection =
    errors.length === 0
      ? "_No errors encountered._"
      : errors
          .map(
            (e) =>
              `- **Step ${e.step}** — \`${e.selector}\` (field: \`${e.fieldId}\`): ${e.message}`
          )
          .join("\n");

  const retrySection =
    retries.length === 0
      ? "_No retries needed._"
      : retries
          .map(
            (r) =>
              `### Retry ${r.attempt} — ${r.outcome}\n` +
              `**Errors:** ${r.errorMessages.join("; ")}\n\n` +
              `**Corrected inputs:**\n\`\`\`json\n${JSON.stringify(r.correctedInputs, null, 2)}\n\`\`\``
          )
          .join("\n\n");

  const outputFiles = [
    `- Trace: \`trace.zip\` (open at [trace.playwright.dev](https://trace.playwright.dev))`,
    `- Screenshots: \`/screenshots/\` (${screenshots.length} captured)`,
  ].join("\n");

  const outcome =
    errors.length === 0
      ? "Completed successfully — no validation errors detected."
      : retries.some((r) => r.outcome === "success")
      ? `Completed after ${retries.length} retry attempt(s).`
      : `Completed with unresolved errors after ${retries.length} retry attempt(s).`;

  const report = `# Walkthrough Report — ${url}

Generated: ${new Date().toISOString()}
Run: \`${timestamp}\`

## Summary

${outcome} ${steps.length} steps executed, ${screenshots.length} screenshots captured, ${errors.length} error(s) encountered, ${retries.length} retry attempt(s).

## Steps

| # | Action | Screenshot |
|---|--------|-----------|
${screenshotTable}

## Errors & Retries

${errorSection}

${retries.length > 0 ? "### Retry Details\n\n" + retrySection : ""}

## Output Files

${outputFiles}
`;

  const reportPath = path.join(runDir, "report.md");
  fs.writeFileSync(reportPath, report, "utf-8");
  return { reportPath };
}
