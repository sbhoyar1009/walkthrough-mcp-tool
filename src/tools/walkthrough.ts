import path from "path";
import { chromium } from "playwright";
import { captureState } from "./capture.js";
import { correctInputsTool } from "./generate.js";
import type {
  InputMap,
  PageAnalysis,
  RetryAttempt,
  WalkthroughError,
  WalkthroughSession,
  WalkthroughStep,
} from "../types.js";

// Maps a DOM selector or error text back to the most likely fieldId
function resolveFieldId(
  errorText: string,
  selector: string,
  analysis: PageAnalysis
): string {
  const normalised = errorText.toLowerCase();

  // Try to find a matching element by id, label, or type keywords
  for (const el of analysis.elements) {
    if (selector.includes(el.id)) return el.id;
    if (normalised.includes(el.label.toLowerCase())) return el.id;
    if (el.type === "password" && normalised.includes("password")) return el.id;
    if (el.type === "email" && normalised.includes("email")) return el.id;
  }

  // Fall back to selector-based guessing
  const selectorMatch = selector.match(/(?:#|id=)([a-zA-Z0-9_-]+)/);
  if (selectorMatch) return selectorMatch[1];

  return "unknown";
}

async function extractDomErrors(
  page: import("playwright").Page
): Promise<{ errors: WalkthroughError[]; stepIndex: number }> {
  const stepIndex = 0; // caller provides step index
  const raw = await page.evaluate(() => {
    const found: Array<{ text: string; selector: string }> = [];

    // Priority 1: aria-live regions
    document
      .querySelectorAll("[role='alert'], [aria-live]")
      .forEach((el) => {
        const text = el.textContent?.trim();
        if (text) {
          found.push({ text, selector: el.id ? `#${el.id}` : el.tagName });
        }
      });

    // Priority 2: form-adjacent error elements
    if (found.length === 0) {
      document
        .querySelectorAll(
          ".error, .error-message, [data-error], .invalid-feedback, .form-error, [class*='error']"
        )
        .forEach((el) => {
          const text = el.textContent?.trim();
          if (text && text.length > 2) {
            const id = el.id || el.className || el.tagName;
            found.push({ text, selector: id });
          }
        });
    }

    // Priority 3: aria-describedby targets on invalid inputs
    if (found.length === 0) {
      document
        .querySelectorAll("input[aria-invalid='true'], input:invalid")
        .forEach((el) => {
          const describedBy = el.getAttribute("aria-describedby");
          if (describedBy) {
            const desc = document.getElementById(describedBy);
            if (desc) {
              found.push({
                text: desc.textContent?.trim() ?? "",
                selector: `#${describedBy}`,
              });
            }
          }
        });
    }

    // Priority 4: full form as last resort
    if (found.length === 0) {
      const form = document.querySelector("form");
      if (form) {
        const text = form.textContent?.trim();
        if (text) found.push({ text: text.slice(0, 300), selector: "form" });
      }
    }

    return found;
  });

  const errors: WalkthroughError[] = raw.map((r, i) => ({
    step: stepIndex + i,
    message: r.text,
    selector: r.selector,
    fieldId: "unknown", // resolved by caller with PageAnalysis
  }));

  return { errors, stepIndex };
}

export async function runWalkthroughTool(params: {
  url: string;
  inputs: InputMap;
  analysis: PageAnalysis;
  maxRetries?: number;
  runDir: string;
  screenshotsDir: string;
}): Promise<WalkthroughSession> {
  const { url, inputs, analysis, maxRetries = 3, runDir, screenshotsDir } = params;

  const steps: WalkthroughStep[] = [];
  const screenshots: string[] = [];
  const errors: WalkthroughError[] = [];
  const retries: RetryAttempt[] = [];

  let currentInputs = { ...inputs };
  let stepIdx = 1;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();

  // Enable trace
  await context.tracing.start({ screenshots: true, snapshots: true });

  const page = await context.newPage();

  try {
    // Step: page load
    process.stdout.write(`\n   Opening ${url}\n`);
    await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });

    const loadCapture = await captureState(page, stepIdx, "page-load", screenshotsDir);
    steps.push({ index: stepIdx, action: "Page loaded", screenshot: loadCapture.screenshotPath });
    screenshots.push(loadCapture.screenshotPath);
    process.stdout.write("    Page loaded\n");
    stepIdx++;

    // Fill each field
    const fillableElements = analysis.elements.filter(
      (e) => e.type !== "submit" && currentInputs[e.id] !== undefined
    );

    for (const el of fillableElements) {
      const value = currentInputs[el.id];
      if (value === undefined) continue;

      try {
        if (el.type === "checkbox") {
          if (value === true || value === "true") {
            await page.check(`#${el.id}`).catch(() =>
              page.check(`[name="${el.id}"]`)
            );
          }
        } else if (el.type === "select") {
          await page
            .selectOption(`#${el.id}`, String(value))
            .catch(() =>
              page.selectOption(`[name="${el.id}"]`, String(value))
            );
        } else if (el.type === "radio") {
          await page
            .check(`input[name="${el.id}"][value="${value}"]`)
            .catch(() => page.check(`#${el.id}`));
        } else {
          // text, email, password, etc.
          const locator = page
            .locator(`#${el.id}`)
            .or(page.locator(`[name="${el.id}"]`))
            .or(page.locator(`[placeholder="${el.placeholder ?? ""}"]`))
            .first();
          await locator.fill(String(value));
        }

        const actionSlug = `fill-${el.id}`;
        const cap = await captureState(page, stepIdx, actionSlug, screenshotsDir);
        steps.push({
          index: stepIdx,
          action: `Fill ${el.label} → ${String(value)}`,
          screenshot: cap.screenshotPath,
        });
        screenshots.push(cap.screenshotPath);
        process.stdout.write(`    ${el.label} filled\n`);
        stepIdx++;
      } catch (err) {
        process.stdout.write(`    Warning: could not fill "${el.label}": ${err}\n`);
      }
    }

    // Submit
    let submitSuccess = false;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      process.stdout.write(
        attempt === 1 ? "\n   Submitting...\n" : `   Retry ${attempt - 1}/${maxRetries}...\n`
      );

      // Find and click submit
      const submitBtn = page
        .locator("button[type='submit']")
        .or(page.locator("input[type='submit']"))
        .or(page.locator("button:has-text('Submit')"))
        .or(page.locator("button:has-text('Sign up')"))
        .or(page.locator("button:has-text('Register')"))
        .or(page.locator("button:has-text('Login')"))
        .or(page.locator("button:has-text('Sign in')"))
        .first();

      try {
        await submitBtn.click({ timeout: 5000 });
      } catch {
        process.stdout.write("   Could not find submit button\n");
        break;
      }

      // Wait briefly for validation to run
      await page.waitForTimeout(1500);

      const submitCapture = await captureState(
        page,
        stepIdx,
        attempt === 1 ? "submit" : `retry-${attempt - 1}`,
        screenshotsDir
      );
      screenshots.push(submitCapture.screenshotPath);
      stepIdx++;

      // Check for DOM errors
      const { errors: domErrors } = await extractDomErrors(page);

      if (domErrors.length === 0) {
        // Check URL changed or success indicator
        const currentUrl = page.url();
        if (currentUrl !== url || (await page.locator("[role='alert']").count()) === 0) {
          process.stdout.write("    Submission successful\n");
          steps.push({
            index: stepIdx - 1,
            action: "Submit form",
            screenshot: submitCapture.screenshotPath,
          });
          submitSuccess = true;
          break;
        }
      }

      // Errors found
      const resolvedErrors = domErrors.map((e) => ({
        ...e,
        fieldId: resolveFieldId(e.message, e.selector, analysis),
      }));

      errors.push(...resolvedErrors);

      const errorMessages = resolvedErrors.map((e) => e.message);
      process.stdout.write(
        `    Error detected: "${errorMessages[0] ?? "unknown error"}"\n`
      );

      steps.push({
        index: stepIdx - 1,
        action: `Submit attempt ${attempt} — error: ${errorMessages[0]?.slice(0, 60) ?? ""}`,
        screenshot: submitCapture.screenshotPath,
      });

      if (attempt > maxRetries) {
        process.stdout.write(
          `   Max retries (${maxRetries}) reached. Logging failure and continuing.\n`
        );
        break;
      }

      // Correct inputs for next attempt
      const corrected = await correctInputsTool({
        originalInputs: currentInputs,
        errorMessages,
        analysis,
      });

      // Re-fill corrected fields
      for (const [fieldId, newValue] of Object.entries(corrected)) {
        if (String(newValue) === String(currentInputs[fieldId])) continue;
        try {
          const locator = page
            .locator(`#${fieldId}`)
            .or(page.locator(`[name="${fieldId}"]`))
            .first();
          await locator.fill(String(newValue));
        } catch {
          // best effort
        }
      }

      retries.push({
        attempt,
        originalInputs: { ...currentInputs },
        errorMessages,
        correctedInputs: corrected,
        outcome: attempt <= maxRetries ? "failure" : "failure",
      });

      currentInputs = { ...currentInputs, ...corrected };
    }

    // Update last retry outcome if we ended up succeeding
    if (submitSuccess && retries.length > 0) {
      retries[retries.length - 1].outcome = "success";
    }

    // Final screenshot
    const finalCapture = await captureState(page, stepIdx, "result", screenshotsDir);
    steps.push({
      index: stepIdx,
      action: submitSuccess ? "Result page" : "Final state (submission incomplete)",
      screenshot: finalCapture.screenshotPath,
    });
    screenshots.push(finalCapture.screenshotPath);

  } finally {
    const traceFile = path.join(runDir, "trace.zip");
    await context.tracing.stop({ path: traceFile });
    await browser.close();

    return {
      url,
      runDir,
      steps,
      screenshots,
      errors,
      retries,
      traceFile,
      reportFile: path.join(runDir, "report.md"),
    };
  }
}
