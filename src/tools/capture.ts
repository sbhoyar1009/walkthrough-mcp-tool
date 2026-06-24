import path from "path";
import type { Page } from "playwright";

export interface CaptureResult {
  screenshotPath: string;
  domSnapshot: string;
}

export async function captureState(
  page: Page,
  stepIndex: number,
  actionSlug: string,
  screenshotsDir: string
): Promise<CaptureResult> {
  const filename = `${String(stepIndex).padStart(2, "0")}-${actionSlug.slice(0, 40)}.png`;
  const screenshotPath = path.join(screenshotsDir, filename);

  await page.screenshot({ path: screenshotPath, fullPage: false });

  const domSnapshot = await page.evaluate(() => {
    const errorSelectors = [
      "[role='alert']",
      "[aria-live]",
      ".error",
      ".error-message",
      "[data-error]",
      ".invalid-feedback",
      ".form-error",
    ];

    const errors: string[] = [];
    for (const sel of errorSelectors) {
      document.querySelectorAll(sel).forEach((el) => {
        const text = el.textContent?.trim();
        if (text) errors.push(text);
      });
    }

    return JSON.stringify({ errors, url: window.location.href });
  });

  return { screenshotPath, domSnapshot };
}
