/**
 * Decides which discount, payment terms, and free months policy allows on a
 * quote. Runs no queries or DML and never reads the clock, so the same input
 * always gives the same result. docs/decision-table.md lists expected results.
 */
public with sharing class PolicyEngine {
  public static final String DISCOUNT = 'DISCOUNT_PCT';
  public static final String PAYMENT_DAYS = 'PAYMENT_TERMS_DAYS';
  public static final String FREE_MONTHS = 'FREE_MONTHS';

  public static final String AUTO_APPROVE = 'AUTO_APPROVE';
  public static final String NEEDS_APPROVAL = 'NEEDS_APPROVAL';
  public static final String COUNTER = 'COUNTER';
  public static final String REJECT = 'REJECT';

  public static final String NOT_FOUND_REASON = 'No such quote was found for this account.';

  private static final List<String> LENIENT_TO_STRICT = new List<String>{
    AUTO_APPROVE,
    NEEDS_APPROVAL,
    COUNTER,
    REJECT
  };
  private static final Integer MAX_WHOLE_NUMBER = 99999;
  private static final Integer OFFER_VALID_DAYS = 14;

  public class InvalidRequestException extends Exception {
  }

  /** A blank term was not requested. */
  public class Request {
    public Decimal discountPercent;
    public Decimal paymentDays;
    public Decimal freeMonths;
  }

  public class Context {
    public String accountTier;
    public Decimal dealAmount;
    /** Contains null when a product has no family. */
    public Set<String> productFamilies;
    public Date quoteExpiration;
    public Date currentDate;
    public List<Pricing_Policy__mdt> rules;
    /** Highest valid commitment by term type. */
    public Map<String, Decimal> activeCommitments;
  }

  public class Term {
    public String type;
    public Decimal requested;
    public String decision;
    public String reasonCode;
    public String reason;
    /** Best value on offer. Only a promise if offerNeedsApproval is false. */
    public Decimal offered;
    public Boolean offerNeedsApproval = false;
    /** Value to add to the ledger, or null if nothing new is committed. */
    public Decimal newCommitment;
    public Decimal autoLimit;
    public Decimal approvalLimit;

    private Term(String type, Decimal requested) {
      this.type = type;
      this.requested = requested;
    }

    private void decide(String decision, String reasonCode, String reason) {
      this.decision = decision;
      this.reasonCode = reasonCode;
      this.reason = reason;
    }
  }

  public class Result {
    public String decision;
    public String reasonCode;
    public String reason;
    public Boolean needsHuman = false;
    public String policyRule;
    public String approverLevel;
    public Date commitmentExpiry;
    public List<Term> terms;
  }

  public static Result evaluate(Request request, Context context) {
    Result result = new Result();
    result.terms = requestedTerms(request);

    List<Term> openTerms = new List<Term>();
    for (Term term : result.terms) {
      Decimal active = context.activeCommitments.get(term.type);
      if (active != null && term.requested <= active) {
        term.offered = active;
        term.decide(
          AUTO_APPROVE,
          'COVERED_BY_COMMITMENT',
          'The current offer, ' +
          describe(term.type, active) +
          ', already covers this request.'
        );
      } else {
        openTerms.add(term);
      }
    }
    if (!openTerms.isEmpty()) {
      decideOpenTerms(openTerms, context, result);
    }
    return summarize(result);
  }

  /** The answer for a missing quote and for a quote of another account. */
  public static Result quoteNotFound(Request request) {
    Result result = new Result();
    result.terms = requestedTerms(request);
    rejectAll(result.terms, 'QUOTE_NOT_FOUND', NOT_FOUND_REASON);
    return summarize(result);
  }

  /**
   * Names of the rules that apply to the quote, or blank if policy cannot
   * decide it. They change exactly when the account tier, the deal size band,
   * or the set of product families changes.
   */
  public static String matchingRuleNames(Context context) {
    return joinNames(matchingRules(context));
  }

  private static String joinNames(List<Pricing_Policy__mdt> rules) {
    List<String> names = new List<String>();
    for (Pricing_Policy__mdt rule : rules) {
      names.add(rule.DeveloperName);
    }
    names.sort();
    return String.join(names, ';');
  }

  private static void decideOpenTerms(
    List<Term> terms,
    Context context,
    Result result
  ) {
    if (
      context.quoteExpiration != null &&
      context.quoteExpiration < context.currentDate
    ) {
      result.needsHuman = true;
      rejectAll(
        terms,
        'QUOTE_EXPIRED',
        'This quote has expired, so a person has to review it.'
      );
      return;
    }
    List<Pricing_Policy__mdt> rules = matchingRules(context);
    if (rules.isEmpty()) {
      result.needsHuman = true;
      rejectAll(
        terms,
        'NO_POLICY_MATCH',
        'No pricing policy applies to this quote, so a person has to review it.'
      );
      return;
    }

    result.policyRule = joinNames(rules);
    // The approver depends on the deal size only, so all matching rules agree.
    result.approverLevel = rules[0].Approver_Level__c;
    result.commitmentExpiry = context.currentDate.addDays(OFFER_VALID_DAYS);
    if (
      context.quoteExpiration != null &&
      context.quoteExpiration < result.commitmentExpiry
    ) {
      result.commitmentExpiry = context.quoteExpiration;
    }
    for (Term term : terms) {
      setLimits(term, rules);
      decideByLimits(term, context.activeCommitments.get(term.type));
    }
  }

  /** One rule per product family, or an empty list if any family has none. */
  private static List<Pricing_Policy__mdt> matchingRules(Context context) {
    List<Pricing_Policy__mdt> matches = new List<Pricing_Policy__mdt>();
    for (String family : context.productFamilies) {
      Integer matchesBefore = matches.size();
      for (Pricing_Policy__mdt rule : context.rules) {
        if (
          rule.Account_Tier__c == context.accountTier &&
          rule.Product_Family__c == family &&
          rule.Min_Deal_Amount__c <= context.dealAmount &&
          (rule.Max_Deal_Amount__c == null ||
          context.dealAmount < rule.Max_Deal_Amount__c)
        ) {
          matches.add(rule);
        }
      }
      if (matches.size() != matchesBefore + 1) {
        return new List<Pricing_Policy__mdt>();
      }
    }
    return matches;
  }

  private static void setLimits(Term term, List<Pricing_Policy__mdt> rules) {
    for (Pricing_Policy__mdt rule : rules) {
      Decimal autoLimit = 0;
      Decimal approvalLimit;
      if (term.type == DISCOUNT) {
        autoLimit = rule.Max_Auto_Discount__c;
        approvalLimit = rule.Max_Approval_Discount__c;
      } else if (term.type == PAYMENT_DAYS) {
        autoLimit = rule.Max_Payment_Days__c;
        approvalLimit = rule.Max_Payment_Days__c;
      } else {
        approvalLimit = rule.Max_Free_Months__c;
      }
      term.autoLimit = lower(term.autoLimit, autoLimit);
      term.approvalLimit = lower(term.approvalLimit, approvalLimit);
    }
  }

  private static void decideByLimits(Term term, Decimal active) {
    String requested = describe(term.type, term.requested);
    if (term.requested <= term.autoLimit) {
      term.offered = term.requested;
      term.newCommitment = term.requested;
      term.decide(
        AUTO_APPROVE,
        'WITHIN_AUTO_LIMIT',
        'We can offer ' + requested + '.'
      );
      return;
    }
    if (term.approvalLimit == 0) {
      term.decide(
        REJECT,
        'NOT_AVAILABLE',
        'We cannot offer ' + requested + ' on this quote.'
      );
      return;
    }

    if (active != null && active >= term.autoLimit) {
      term.offered = active;
    } else if (term.autoLimit > 0) {
      term.offered = term.autoLimit;
      term.newCommitment = term.autoLimit;
    }
    String available = term.offered == null
      ? ''
      : ' Available now: ' + describe(term.type, term.offered) + '.';

    if (term.requested <= term.approvalLimit) {
      term.decide(
        NEEDS_APPROVAL,
        'ABOVE_AUTO_LIMIT',
        'A person has to approve ' + requested + '.' + available
      );
      return;
    }
    if (term.autoLimit == 0 && (active == null || active < term.approvalLimit)) {
      term.offered = term.approvalLimit;
      term.offerNeedsApproval = true;
      // The limit itself stays out of the text: nothing in the ledger backs it.
      available = ' A smaller request can be sent for approval.';
    }
    term.decide(
      COUNTER,
      'ABOVE_APPROVAL_LIMIT',
      'Policy does not allow ' + requested + '.' + available
    );
  }

  private static void rejectAll(
    List<Term> terms,
    String reasonCode,
    String reason
  ) {
    for (Term term : terms) {
      term.decide(REJECT, reasonCode, reason);
    }
  }

  private static Result summarize(Result result) {
    List<String> reasons = new List<String>();
    Integer strictest = -1;
    for (Term term : result.terms) {
      Integer strictness = LENIENT_TO_STRICT.indexOf(term.decision);
      if (strictness > strictest) {
        strictest = strictness;
        result.decision = term.decision;
        result.reasonCode = term.reasonCode;
      }
      if (!reasons.contains(term.reason)) {
        reasons.add(term.reason);
      }
    }
    result.reason = String.join(reasons, ' ');
    return result;
  }

  /** Throws InvalidRequestException if a value makes no sense in any policy. */
  public static List<Term> requestedTerms(Request request) {
    List<Term> terms = new List<Term>();
    if (request.discountPercent != null) {
      require(
        request.discountPercent > 0 &&
          request.discountPercent <= 100 &&
          request.discountPercent.setScale(2) == request.discountPercent,
        'The discount must be above 0 and at most 100, with up to two decimals',
        request.discountPercent
      );
      terms.add(new Term(DISCOUNT, request.discountPercent));
    }
    if (request.paymentDays != null) {
      requireWholeNumber('Payment terms in days', request.paymentDays);
      terms.add(new Term(PAYMENT_DAYS, request.paymentDays));
    }
    if (request.freeMonths != null) {
      requireWholeNumber('Free months', request.freeMonths);
      terms.add(new Term(FREE_MONTHS, request.freeMonths));
    }
    if (terms.isEmpty()) {
      throw new InvalidRequestException(
        'Request a discount, payment terms, or free months.'
      );
    }
    return terms;
  }

  private static void requireWholeNumber(String label, Decimal value) {
    require(
      value > 0 && value <= MAX_WHOLE_NUMBER && value.setScale(0) == value,
      label + ' must be a whole number from 1 to ' + MAX_WHOLE_NUMBER,
      value
    );
  }

  private static void require(Boolean valid, String rule, Decimal value) {
    if (!valid) {
      throw new InvalidRequestException(rule + '. Received: ' + value + '.');
    }
  }

  private static Decimal lower(Decimal current, Decimal candidate) {
    return current == null ? candidate : Math.min(current, candidate);
  }

  public static String describe(String type, Decimal value) {
    String amount = value.stripTrailingZeros().toPlainString();
    if (type == DISCOUNT) {
      return 'a discount of ' + amount + '%';
    }
    if (type == PAYMENT_DAYS) {
      return 'payment terms of ' + amount + ' days';
    }
    return amount + (value == 1 ? ' free month' : ' free months');
  }
}
