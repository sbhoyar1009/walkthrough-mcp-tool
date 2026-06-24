export interface FormElement {
  id: string;
  type:
    | "text"
    | "email"
    | "password"
    | "select"
    | "checkbox"
    | "radio"
    | "submit"
    | "other";
  label: string;
  required: boolean;
  placeholder?: string;
  options?: string[];
}

export interface ValidationRule {
  fieldId: string;
  rule: string;
}

export interface PageAnalysis {
  entryFile: string;
  elements: FormElement[];
  validationRules: ValidationRule[];
  states: string[];
  routes: string[];
}

export interface InputMap {
  [fieldId: string]: string | boolean;
}

export interface WalkthroughStep {
  index: number;
  action: string;
  screenshot: string;
}

export interface WalkthroughError {
  step: number;
  message: string;
  selector: string;
  fieldId: string;
}

export interface RetryAttempt {
  attempt: number;
  originalInputs: InputMap;
  errorMessages: string[];
  correctedInputs: InputMap;
  outcome: "success" | "failure";
}

export interface WalkthroughSession {
  url: string;
  runDir: string;
  steps: WalkthroughStep[];
  screenshots: string[];
  errors: WalkthroughError[];
  retries: RetryAttempt[];
  traceFile: string;
  reportFile: string;
}
