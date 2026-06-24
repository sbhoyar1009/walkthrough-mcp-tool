import type { PageAnalysis } from "../types.js";

export function buildGeneratePrompt(analysis: PageAnalysis): string {
  const elementsSummary = analysis.elements
    .filter((e) => e.type !== "submit")
    .map(
      (e) =>
        `- id: "${e.id}", type: ${e.type}, label: "${e.label}", required: ${e.required}${
          e.placeholder ? `, placeholder: "${e.placeholder}"` : ""
        }${e.options?.length ? `, options: [${e.options.map((o) => `"${o}"`).join(", ")}]` : ""}`
    )
    .join("\n");

  const rulesSummary = analysis.validationRules
    .map((r) => `- ${r.fieldId}: ${r.rule}`)
    .join("\n");

  return `Generate realistic, contextually valid dummy input values for this web form.

## Form Elements
${elementsSummary}

## Validation Rules
${rulesSummary || "None specified"}

Return ONLY valid JSON (no markdown prose outside the code block):

\`\`\`json
{
  "<fieldId>": "<value>"
}
\`\`\`

Rules:
- Generate values that look like real user input (e.g. "alex.morgan@testmail.dev" not "test@test.com")
- Respect ALL validation rules exactly
- For password fields: use something memorable but valid (e.g. "Walkthrough#42")
- For "confirm password" style fields: use the same value as the password field
- For select/radio: pick the first or most common option
- For checkboxes: use true for required ones, false for optional
- For name fields: use realistic first/last names
- Omit submit button fields from the output
- Return fieldIds that exactly match the element ids provided`;
}

export function buildCorrectInputsPrompt(
  originalInputs: Record<string, string | boolean>,
  errorMessages: string[],
  analysis: PageAnalysis
): string {
  const rulesSummary = analysis.validationRules
    .map((r) => `- ${r.fieldId}: ${r.rule}`)
    .join("\n");

  return `A form submission failed with validation errors. Generate corrected input values.

## Original Inputs
${JSON.stringify(originalInputs, null, 2)}

## Validation Errors Detected
${errorMessages.map((e) => `- ${e}`).join("\n")}

## Validation Rules
${rulesSummary || "None specified"}

Return ONLY valid JSON with corrected values:

\`\`\`json
{
  "<fieldId>": "<corrected value>"
}
\`\`\`

Rules:
- Return ALL fields from the original inputs, corrected where needed
- Address EVERY error message listed above
- Keep fields that didn't cause errors unchanged`;
}
