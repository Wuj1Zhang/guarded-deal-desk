/** Turns stored values into words for people. */
import type { Claim, Term } from "./api.ts";

export function termText({ type, value }: Term): string {
  switch (type) {
    case "DISCOUNT_PCT":
      return `${value}% discount`;
    case "PAYMENT_TERMS_DAYS":
      return `${value} days to pay`;
    case "FREE_MONTHS":
      return `${value} free ${value === 1 ? "month" : "months"}`;
    default:
      return `${type} ${value}`;
  }
}

export function claimText({ kind, value }: Claim): string {
  switch (kind) {
    case "percent":
      return `${value}%`;
    case "days":
      return `${value} days`;
    case "months":
      return `${value} months`;
    case "amount":
      return `$${value.toLocaleString("en-US")}`;
    case "number":
      return String(value);
    case "wording":
      return "a promise without a number";
  }
}

/** "APPROVAL_REQUESTED" becomes "Approval requested". */
export function nameText(name: string): string {
  const words = name.toLowerCase().replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Summaries look like "DISCOUNT_PCT 10.00" or "SALES_MANAGER: reason". */
export function summaryText(summary: string): string {
  const term = /^([A-Z_]+) (\d+(?:\.\d+)?)$/.exec(summary);
  if (term?.[1]) return termText({ type: term[1], value: Number(term[2]) });
  return summary.replace(/^[A-Z][A-Z_]+(?=:|$)/, nameText);
}
