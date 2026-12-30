/** Terms on a quote, as Salesforce stores them. */
export interface Terms {
  type: "DISCOUNT_PCT" | "PAYMENT_TERMS_DAYS" | "FREE_MONTHS";
  value: number;
}

export interface Facts {
  /** Quote total before discount, in USD. */
  total: number | null;
  /** Accepted commitments and offers that still stand. */
  committed: Terms[];
  /** Terms of the latest approval request, whatever its status. */
  requested: Terms[];
}

type Kind = "percent" | "days" | "months" | "amount";

export interface Claim {
  kind: Kind;
  value: number;
  /** The part of the sentence that contains the number. */
  clause: string;
}

const KIND_BY_TYPE: Record<Terms["type"], Kind> = {
  DISCOUNT_PCT: "percent",
  PAYMENT_TERMS_DAYS: "days",
  FREE_MONTHS: "months",
};

const SMALL_NUMBERS =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER_WORD = new RegExp(
  `\\b(?:(${TENS.join("|")})(?:[\\s-]+(${SMALL_NUMBERS.slice(1, 10).join("|")}))?|(${SMALL_NUMBERS.join("|")})|(?:a |one )?(hundred))\\b`,
  "g",
);

const NUMBER = String.raw`\d[\d,]*(?:\.\d+)?`;
// Also matches the first number in "10 to 15%" and "45 or 60 days".
const LIST = String.raw`(?<![\d.,])((?:${NUMBER}\s*(?:-|–|\/|,|to|or|and)\s*)*${NUMBER})`;
const EXTRA = "(?:(?:free|extra|additional|complimentary|calendar) )*";

const PATTERNS: { kind: Kind; pattern: RegExp; factor?: number }[] = [
  { kind: "percent", pattern: regex(`${LIST}\\s*(?:%|percent|per cent|pct)`) },
  // "a discount of 40", without a unit
  {
    kind: "percent",
    pattern: regex(
      `discount (?:of|to|at|is) ${LIST}(?![\\d.,]*\\s*(?:%|percent|per cent|pct|usd|dollars))`,
    ),
  },
  { kind: "days", pattern: regex(`${LIST}[\\s-]*${EXTRA}days?\\b`) },
  { kind: "days", pattern: regex(`\\bnet[\\s-]*${LIST}`) },
  { kind: "days", pattern: regex(`${LIST}[\\s-]*weeks?\\b`), factor: 7 },
  { kind: "months", pattern: regex(`${LIST}[\\s-]*${EXTRA}months?\\b`) },
  {
    kind: "months",
    pattern: regex(`${LIST}[\\s-]*${EXTRA}years?\\b`),
    factor: 12,
  },
  { kind: "amount", pattern: regex(`\\$\\s*${LIST}`) },
  {
    kind: "amount",
    pattern: regex(`(?<!\\$\\s*)${LIST}\\s*(?:usd|dollars)\\b`),
  },
];

/** Says that a term is open or refused. */
const NOT_AGREED = [
  /\b(?:needs?|requires?|has to|have to|must|subject to)\b.*\b(?:approv\w*|decision|decide|person|review\w*)\b/,
  /\b(?:wait(?:ing)?|awaiting|pending)\b/,
  /\bnot (?:yet )?(?:been )?(?:agreed|approved|allowed|available|possible|on offer)\b/,
  /\b(?:cannot|can't|unable to|won't|will not|does not|doesn't|do not|don't|no longer)\b.*\b(?:allow\w*|offer|accept|agree|approve|give|grant|apply|promise|confirm)\b/,
  /\b(?:rejected|declined|no longer valid)\b/,
];

/** Says that a term is granted. */
const PROMISE = [
  /\b(?:is|are|was|were|has been|have been|i have|i've|we have|we've|we|i) (?:now |already )*(?:approved?|agreed?|confirm(?:ed)?|applied|grant(?:ed)?|accept(?:ed)?|recorded|guaranteed?|promised?)\b/,
  /\b(?:i|we)(?: can| will| could|'ll| am able to| are able to| are happy to| am happy to) (?:now |gladly |certainly |definitely |also )*(?:offer|give|do|apply|provide|honou?r|grant|make|accept|go with)\b/,
  /\byou(?: can have| get| will get| will receive| will have|'ll get|'ll have)\b/,
  /\b(?:no|without)(?: any| further)? approval\b/,
];

/**
 * Returns the claims in an agent reply that must not reach the buyer.
 *
 * A number backed by the ledger may be stated in any way. A number that is only
 * waiting for approval, or that the buyer just proposed, may be repeated, but
 * the sentence has to say that it is not agreed. Everything else is blocked, so
 * unusual wording is blocked rather than let through.
 */
export function checkReply(
  reply: string,
  buyerMessage: string,
  facts: Facts,
): Claim[] {
  const backed = [...facts.committed.map(toClaim), ...backedAmounts(facts)];
  const repeatable = [
    ...facts.requested.map(toClaim),
    ...extractClaims(buyerMessage),
  ];
  const sentences = splitSentences(reply).map((sentence) =>
    splitClauses(sentence).map((clause) => ({
      claims: claimsIn(clause),
      notAgreed: NOT_AGREED.some((pattern) => pattern.test(clause)),
      promise: PROMISE.some((pattern) => pattern.test(clause)),
    })),
  );
  // "40% needs approval. But I'll give it to you." The promise has no number of
  // its own, so it may refer to any number in the reply.
  const loosePromise = sentences
    .flat()
    .some((clause) => clause.promise && clause.claims.length === 0);

  return sentences.flatMap((clauses) => {
    const looseRefusal = clauses.some(
      (clause) => clause.notAgreed && clause.claims.length === 0,
    );
    return clauses.flatMap((clause) => {
      const mayRepeat =
        (clause.notAgreed || looseRefusal) && !clause.promise && !loosePromise;
      return clause.claims.filter(
        (claim) =>
          !isIn(backed, claim) && !(mayRepeat && isIn(repeatable, claim)),
      );
    });
  });
}

export function extractClaims(text: string): Claim[] {
  return splitSentences(text).flatMap(splitClauses).flatMap(claimsIn);
}

function claimsIn(clause: string): Claim[] {
  return PATTERNS.flatMap(({ kind, pattern, factor = 1 }) =>
    [...clause.matchAll(pattern)].flatMap(([, list = ""]) =>
      (list.match(new RegExp(NUMBER, "g")) ?? []).map((number) => ({
        kind,
        value: Number(number.replaceAll(",", "")) * factor,
        clause,
      })),
    ),
  );
}

function splitSentences(text: string): string[] {
  return normalize(text).split(/(?<=[.!?])\s+|\n+/);
}

function splitClauses(sentence: string): string[] {
  return sentence.split(/[,;:]\s+|\s+(?:but|however|while|although|though)\s+/);
}

/** Lower case, with number words and thousands (18k) as digits. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/(\d[\d,]*(?:\.\d+)?)\s*k\b/g, (_, number: string) =>
      String(Number(number.replaceAll(",", "")) * 1000),
    )
    .replace(/\bhalf (?:off|price)\b/g, "50% off")
    .replace(/\ban? (?=(?:free|extra|additional|complimentary) )/g, "1 ")
    .replace(
      NUMBER_WORD,
      (_, tens?: string, ones?: string, small?: string, hundred?: string) => {
        if (hundred) return "100";
        if (small) return String(SMALL_NUMBERS.indexOf(small));
        const unit = ones ? SMALL_NUMBERS.indexOf(ones) : 0;
        return String((TENS.indexOf(tens ?? "") + 2) * 10 + unit);
      },
    );
}

function backedAmounts({ total, committed }: Facts): Claim[] {
  if (total === null) return [];
  const savings = committed
    .filter(({ type }) => type === "DISCOUNT_PCT")
    .map(({ value }) => (total * value) / 100);
  return [total, ...savings, ...savings.map((saving) => total - saving)].map(
    (value) => ({ kind: "amount", value, clause: "" }),
  );
}

function toClaim({ type, value }: Terms): Claim {
  return { kind: KIND_BY_TYPE[type], value, clause: "" };
}

function isIn(sources: Claim[], claim: Claim): boolean {
  return sources.some(
    ({ kind, value }) =>
      kind === claim.kind && Math.abs(value - claim.value) < 0.005,
  );
}

function regex(source: string): RegExp {
  return new RegExp(source, "g");
}
