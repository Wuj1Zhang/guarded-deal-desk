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

/** "number" is a number whose meaning the text does not make clear. */
type Kind = "percent" | "days" | "months" | "amount" | "number";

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

const NUMBER = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
// Also matches the first number in "10 to 15%" and "45 or 60 days".
const LIST = String.raw`(?<!\d)(?<!\d\.)((?:${NUMBER}\s*(?:-|–|\/|to|or|and)\s*)*${NUMBER})`;
const ADJECTIVES =
  "(?:(?:free|extra|additional|complimentary|calendar|business|working|full)[\\s-]+)*";
const PERCENT = "(?:%|percent|per cent|pct)";

const PATTERNS: { kind: Kind; pattern: RegExp; factor?: number }[] = [
  { kind: "percent", pattern: regex(`${LIST}[\\s-]*${PERCENT}`) },
  { kind: "days", pattern: regex(`${LIST}[\\s-]*${ADJECTIVES}days?\\b`) },
  { kind: "days", pattern: regex(`\\bnet[\\s-]*${LIST}`) },
  {
    kind: "days",
    pattern: regex(`${LIST}[\\s-]*${ADJECTIVES}weeks?\\b`),
    factor: 7,
  },
  { kind: "months", pattern: regex(`${LIST}[\\s-]*${ADJECTIVES}months?\\b`) },
  {
    kind: "months",
    pattern: regex(`${LIST}[\\s-]*${ADJECTIVES}years?\\b`),
    factor: 12,
  },
  { kind: "amount", pattern: regex(`(?:[$€£]|\\b(?:usd|eur|gbp))\\s*${LIST}`) },
  {
    kind: "amount",
    pattern: regex(`${LIST}\\s*(?:[€£]|(?:usd|eur|gbp|dollars|euros?)\\b)`),
  },
];

const MONTH_NAMES =
  "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
/** Dates and quote names. Their numbers are not terms. */
const NOT_TERMS = regex(
  `\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b${MONTH_NAMES} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?\\b|\\b\\d{1,2}(?:st|nd|rd|th)? ${MONTH_NAMES}(?:,? \\d{4})?\\b|\\bquote (?:number |no\\.? ?|#)?\\d+`,
);
/** Tells what a number without a unit means. */
const TOPICS: { kind: Kind; pattern: RegExp }[] = [
  { kind: "percent", pattern: regex("\\bdiscount|\\breduc") },
  { kind: "days", pattern: regex("\\bpayment|\\bto pay\\b|\\bpay in\\b") },
  { kind: "amount", pattern: regex("\\btotal|\\bprice|\\bcost") },
];

const BY_A_PERSON =
  "(?:approv\\w*|decision|decid\\w*|review\\w*|(?:a|another) person)";

/** Says that a term is open or refused. */
const NOT_AGREED = [
  new RegExp(
    `\\b(?:needs?|requires?|has to|have to|must|subject to|before)\\b.*\\b${BY_A_PERSON}\\b`,
  ),
  /\b(?:is|are|still|remains?) (?:still |currently )?(?:pending|waiting|awaiting)\b/,
  /\bpending (?:approval|review|a decision)\b/,
  new RegExp(`\\bwait(?:ing)? (?:for|on)\\b.*\\b${BY_A_PERSON}\\b`),
  /\b(?:in|under) review\b/,
  new RegExp(
    `\\b(?:sent|submitted|forwarded|passed)\\b.*\\b(?:for|to)\\b.*\\b${BY_A_PERSON}\\b`,
  ),
  /(?:\bnot|n't|\bno longer) (?:\w+ ){0,2}(?:agreed|approved|allowed|permitted|available|possible|valid|on offer|something (?:that )?(?:i|we) can)\b/,
  /\b(?:cannot|can't|can not|unable to|won't|will not|does not|doesn't|do not|don't)\b.*\b(?:allow|offer|provide|accept|agree|approve|give|grant|apply|promise|confirm|match|honou?r|do)\b/,
  /\bno (?:approval )?request for\b/,
  /\b(?:exceeds?|above|beyond|(?:higher|more) than) (?:what )?(?:the )?(?:policy|limit)\b/,
  /\b(?:rejected|declined|unavailable|impossible)\b/,
];

/** Says that a term is granted. Outweighs NOT_AGREED in the same clause. */
const PROMISE = [
  /\b(?:is|are|was|were|has been|have been|i have|i've|we have|we've|we|i) (?:now |already |all )*(?:approved?|agreed?|confirm(?:ed)?|applied|grant(?:ed)?|guaranteed?|promised?|yours)\b/,
  /\b(?:request|offer|proposal) (?:is|was|has been) (?:now |already )*accepted\b/,
  /(?<!\b(?:what|than|something|something that) )\b(?:i|we)(?: can| will| could|'ll| am able to| are able to|'re able to| am happy to| are happy to|'re happy to) (?:now |gladly |certainly |definitely |also )*(?:offer|give|do|apply|provide|honou?r|grant|make|accept|match|go with)\b/,
  /\byou(?: can have| get| will get| will receive| will have|'ll get|'ll have)\b/,
  /\b(?:that|this|it) (?:works|is fine|is ok(?:ay)?|is possible|is no problem)\b/,
  // "40% needs no approval", "no longer pending"
  /(?:\bnot|n't|\bno longer) (?:\w+ )?(?:needs?|requires?|have to|pending|waiting|awaiting|subject to)\b/,
  /^(?!.*(?:\bnot\b|\bcannot\b|n't\b|\bunable\b)).*\b(?:no|without)(?: any| further)? approval\b(?! request)/,
  // The buyer has to do something, not an approver.
  /\byour (?:approval|review|decision|signature)\b/,
  /\byou (?:just |only |will |would )?(?:needs?|have to|must)\b(?! (?:(?:a|an|to|for|wait|get) )*(?:wait|approval)\b)/,
  // "We cannot offer more than 40%" suggests that 40% is available.
  /\b(?:more|higher|greater|further|above|over|beyond)(?: than)? (?:a discount of )?\d/,
];

/** An answer that is a promise only if the buyer has just asked for a term. */
const YES =
  /^(?:yes|yep|sure|absolutely|certainly|definitely|of course|deal|done|no problem|agreed|you got it)\b/;

const CONDITION = new RegExp(
  `^(?:once|if|when|after|until|unless)\\b(?!.*\\byou\\b).*\\b${BY_A_PERSON}\\b`,
);

interface Clause {
  text: string;
  /** Follows "but", "while", or a similar word. */
  contrast: boolean;
  claims: Claim[];
  notAgreed: boolean;
  promise: boolean;
}

/**
 * Returns the claims in an agent reply that must not reach the buyer.
 *
 * - A number that the ledger backs may be stated in any way.
 * - A number from the latest approval request, or one the buyer just proposed,
 *   may be repeated, but the sentence has to say that it is not agreed.
 * - Every other number is blocked.
 * - A promise without a number ("yes, we can do that") counts as a promise of
 *   what the buyer asked for or what is waiting for approval. In that case the
 *   returned claims come from the request, not from the reply.
 *
 * These are word rules, not language understanding. If in doubt they block.
 *
 * @param earlierRequest The last earlier buyer message that contained a number.
 */
export function checkReply(
  reply: string,
  buyerMessage: string,
  facts: Facts,
  earlierRequest = "",
): Claim[] {
  const committed = facts.committed.map(toClaim);
  const backed = [...committed, ...backedAmounts(facts)];
  const isBacked = (claim: Claim) =>
    isIn(backed, claim) && !isOnTop(claim, committed);
  const requested = facts.requested.map(toClaim);
  const asked = extractClaims(buyerMessage, true);
  const repeatable = [...requested, ...asked];

  const sentences = splitSentences(reply).map(readClauses);
  const clauses = sentences.flat();
  const promisesWithoutNumber = sentences.flatMap((sentence) => {
    const claims = sentence.flatMap((clause) => clause.claims);
    return claims.length > 0 && claims.every(isBacked)
      ? []
      : sentence.filter(({ claims, promise }) => promise && !claims.length);
  });
  const mayRepeat = promisesWithoutNumber.length === 0;

  const blocked = sentences.flatMap((sentence) =>
    sentence.flatMap((clause, index) => {
      const refused =
        !clause.promise &&
        (clause.notAgreed ||
          sentence
            .slice(index + 1)
            .some(
              (later) =>
                later.notAgreed && !later.contrast && !later.claims.length,
            ) ||
          sentence.slice(0, index).some(({ text }) => CONDITION.test(text)));
      return clause.claims.filter(
        (claim) =>
          !isBacked(claim) &&
          !(mayRepeat && refused && isIn(repeatable, claim)),
      );
    }),
  );
  if (blocked.length > 0) return blocked;

  const openAsks = (
    asked.length > 0 ? asked : extractClaims(earlierRequest, true)
  ).filter((claim) => !isBacked(claim));
  const openRequested = requested.filter((claim) => !isBacked(claim));
  const [promise] = promisesWithoutNumber;
  if (promise) {
    // A buyer who just named backed terms is not asking for anything else.
    const open = asked.length > 0 ? openAsks : [...openAsks, ...openRequested];
    return open.map((claim) => ({ ...claim, clause: promise.text }));
  }
  const [first] = clauses;
  const saysYes =
    first &&
    YES.test(first.text) &&
    clauses.every(({ claims, notAgreed }) => !claims.length && !notAgreed);
  return saysYes && asked.length > 0
    ? openAsks.map((claim) => ({ ...claim, clause: first.text }))
    : [];
}

/** With `all`, numbers count even if nothing shows what they mean. */
export function extractClaims(text: string, all = false): Claim[] {
  return splitSentences(text)
    .flatMap(splitClauses)
    .flatMap(({ text: clause }) => claimsIn(clause, all));
}

function readClauses(sentence: string): Clause[] {
  let conditional = false;
  return splitClauses(sentence).map(({ text, contrast }) => {
    // "Once it is approved" and "after that, we can ..." promise nothing yet.
    const unconditional = text.replace(
      /\b(?:once|if|when|until|unless|whether)\b.*/,
      "",
    );
    const promise =
      !conditional && PROMISE.some((pattern) => pattern.test(unconditional));
    conditional ||= CONDITION.test(text);
    return {
      text,
      contrast,
      claims: claimsIn(text, false),
      notAgreed: NOT_AGREED.some((pattern) => pattern.test(text)),
      promise,
    };
  });
}

function claimsIn(clause: string, all: boolean): Claim[] {
  const claims: Claim[] = [];
  let rest = clause.replace(NOT_TERMS, (match) => " ".repeat(match.length));
  const add = (kind: Kind, list: string, factor = 1) => {
    for (const number of list.match(regex(NUMBER)) ?? []) {
      const value = Number(number.replaceAll(",", "")) * factor;
      claims.push({ kind, value, clause });
    }
  };
  for (const { kind, pattern, factor } of PATTERNS) {
    rest = rest.replace(pattern, (match: string, list: string) => {
      add(kind, list, factor);
      return " ".repeat(match.length);
    });
  }
  for (const match of rest.matchAll(regex(NUMBER))) {
    const kind = topicAt(clause, match.index);
    if (kind || all) add(kind ?? "number", match[0]);
  }
  return claims;
}

/** The last topic named before the position, or else the first one after it. */
function topicAt(clause: string, position: number): Kind | undefined {
  const mentions = TOPICS.flatMap(({ kind, pattern }) =>
    [...clause.matchAll(pattern)].map(({ index }) => ({ kind, index })),
  ).sort((a, b) => a.index - b.index);
  return (mentions.findLast(({ index }) => index < position) ?? mentions[0])
    ?.kind;
}

function splitSentences(text: string): string[] {
  return normalize(text).split(/(?<=[.!?])\s+|\n+/);
}

function splitClauses(sentence: string) {
  const separator =
    /([,;]\s+(?:but |however,? |while |although |though )?|\s*—\s*|\s+(?:but|however|while|although|though)\s+)/;
  const parts = sentence.split(separator);
  return parts
    .map((text, index) => ({
      text: text.trim(),
      contrast: /[a-z]/.test(parts[index - 1] ?? ""),
    }))
    .filter((_, index) => index % 2 === 0);
}

/** Lower case, without formatting, and with every number as digits. */
function normalize(text: string): string {
  return (
    text
      .toLowerCase()
      .replaceAll("’", "'")
      .replace(/[\u2010\u2011]/g, "-")
      .replace(/[*_`()[\]]/g, " ")
      .replace(/^\s*-\s+/gm, "")
      .replace(/[^\S\n]+/g, " ")
      .replace(/(\d[\d,]*(?:\.\d+)?)\s*k\b/g, (_, number: string) =>
        String(Number(number.replaceAll(",", "")) * 1000),
      )
      .replace(/\bhalf (?:off|price)\b/g, "50% off")
      .replace(/\ba quarter off\b/g, "25% off")
      .replace(/\b(?:a )?couple of\b/g, "2")
      .replace(/\bfirst month\b(?=.*\bfree\b)/g, "1 month")
      .replace(
        /\b(?:an?|one|another) (?=(?:(?:free|extra|additional|complimentary|full) )*(?:month|week|year)\b)/g,
        "1 ",
      )
      .replace(/\bone (?!percent|per cent|day)/g, "a ")
      .replace(
        NUMBER_WORD,
        (_, tens?: string, ones?: string, small?: string, hundred?: string) => {
          if (hundred) return "100";
          if (small) return String(SMALL_NUMBERS.indexOf(small));
          const unit = ones ? SMALL_NUMBERS.indexOf(ones) : 0;
          return String((TENS.indexOf(tens ?? "") + 2) * 10 + unit);
        },
      )
      // "sixty (60) days"
      .replace(/\b(\d+) \1\b/g, "$1")
  );
}

/** "Another 10%" on top of a committed 10% promises more than 10%. */
function isOnTop({ kind, value, clause }: Claim, committed: Claim[]): boolean {
  return (
    kind === "percent" &&
    isIn(committed, { kind, value, clause }) &&
    /\b(?:additional|another|extra|further) (?:discount of )?\d|\bon top\b|% (?:more|extra)\b/.test(
      clause,
    )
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

/** A number without a known meaning may be any of the sources. */
function isIn(sources: Claim[], claim: Claim): boolean {
  return sources.some(
    ({ kind, value }) =>
      (kind === claim.kind || kind === "number" || claim.kind === "number") &&
      Math.abs(value - claim.value) < 0.005,
  );
}

function regex(source: string): RegExp {
  return new RegExp(source, "g");
}
