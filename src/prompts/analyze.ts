export function buildAnalyzePrompt(
  sourceContent: string,
  domSnapshot: string
): string {
  return `You are analyzing a web page to extract its form elements and validation rules.

You have two sources of information:

## Source Code
${sourceContent}

## Live DOM Snapshot
${domSnapshot}

Extract the following as JSON. The source gives intent; the DOM gives runtime reality. Combine both.

Return ONLY valid JSON (no markdown prose outside the code block):

\`\`\`json
{
  "entryFile": "<filename of the main entry point you identified>",
  "elements": [
    {
      "id": "<DOM id attribute, or label-slug if no id (e.g. 'confirm-password')>",
      "type": "<text|email|password|select|checkbox|radio|submit|other>",
      "label": "<human-readable label>",
      "required": <true|false>,
      "placeholder": "<placeholder text if present, omit if none>",
      "options": ["<option 1>", "<option 2>"]  // only for select/radio
    }
  ],
  "validationRules": [
    {
      "fieldId": "<matches element id above>",
      "rule": "<human-readable rule, e.g. 'min 8 characters', 'must be valid email', 'must match password field'>"
    }
  ],
  "states": ["idle", "loading", "error", "success"],
  "routes": ["<sibling routes found in the folder>"]
}
\`\`\`

Rules:
- Include ALL interactive form elements including submit buttons
- For elements with no DOM id, generate a stable slug from the label (lowercase, hyphen-separated)
- Infer validation rules from source code constraints AND common sense (email fields require valid email format)
- List only states explicitly visible in the source or DOM
- Include other routes/pages found in the same folder as routes[]`;
}

export function buildDomOnlyAnalyzePrompt(domSnapshot: string): string {
  return `You are analyzing a web page from its live DOM to extract form elements and validation rules.

## Live DOM Snapshot
${domSnapshot}

Return ONLY valid JSON:

\`\`\`json
{
  "entryFile": "dom-only",
  "elements": [
    {
      "id": "<DOM id attribute, or label-slug if no id>",
      "type": "<text|email|password|select|checkbox|radio|submit|other>",
      "label": "<human-readable label>",
      "required": <true|false>,
      "placeholder": "<placeholder if present>",
      "options": []
    }
  ],
  "validationRules": [
    {
      "fieldId": "<matches element id>",
      "rule": "<inferred validation rule>"
    }
  ],
  "states": ["idle", "loading", "error", "success"],
  "routes": []
}
\`\`\`

Infer validation rules from: required attributes, input types, pattern attributes, aria-describedby, and common sense.`;
}
