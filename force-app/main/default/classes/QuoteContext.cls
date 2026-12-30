/**
 * A locked quote with the records that a decision about it depends on.
 *
 * The deal classes use system mode so that users, including the agent's, need
 * no direct write access to commitments or approvals. Sharing still applies.
 * Publishing events is the exception: it needs Create on Deal_Event__e.
 */
public with sharing class QuoteContext {
  public final Quote quote;
  public final List<QuoteLineItem> lines;
  /** Offered and accepted commitments, including expired offers. */
  public final List<Commitment__c> commitments;
  /** Null if there is none. */
  public final Approval_Request__c latestRequest;
  /** Null if no request is pending. */
  public final Approval_Request__c pendingRequest;
  /** Names of the pricing rules that apply to the quote now. */
  private final String ruleNames;

  private QuoteContext(Quote quote) {
    this.quote = quote;
    this.lines = [
      SELECT Product2.Family
      FROM QuoteLineItem
      WHERE QuoteId = :quote.Id
      WITH SYSTEM_MODE
    ];
    this.commitments = [
      SELECT Type__c, Value__c, Status__c, Expires_On__c, Policy_Rule__c
      FROM Commitment__c
      WHERE Quote__c = :quote.Id AND Status__c IN ('OFFERED', 'ACCEPTED')
      WITH SYSTEM_MODE
    ];
    List<Approval_Request__c> requests = [
      SELECT
        Status__c,
        Approver_Level__c,
        Requested_Discount__c,
        Discount_Decision__c,
        Requested_Payment_Days__c,
        Payment_Decision__c,
        Requested_Free_Months__c,
        Free_Months_Decision__c,
        Status_Reason__c
      FROM Approval_Request__c
      WHERE Quote__c = :quote.Id
      WITH SYSTEM_MODE
      ORDER BY Name DESC
      LIMIT 1
    ];
    this.latestRequest = requests.isEmpty() ? null : requests[0];
    // A new request supersedes the pending one, so only the latest can be open.
    this.pendingRequest = latestRequest?.Status__c == 'PENDING'
      ? latestRequest
      : null;
    this.ruleNames = PolicyEngine.matchingRuleNames(dealFacts());
  }

  /**
   * Returns null if the quote does not exist. The lock lasts until the
   * transaction ends, so parallel requests cannot act on the same old state.
   */
  public static QuoteContext loadLocked(Id quoteId) {
    List<Quote> quotes = [
      SELECT
        Name,
        Subtotal,
        ExpirationDate,
        Opportunity.AccountId,
        Opportunity.Account.Tier__c
      FROM Quote
      WHERE Id = :quoteId
      WITH SYSTEM_MODE
      FOR UPDATE
    ];
    return quotes.isEmpty() ? null : new QuoteContext(quotes[0]);
  }

  public Boolean belongsTo(Id accountId) {
    return accountId != null && quote.Opportunity.AccountId == accountId;
  }

  /**
   * An offer stands only while the quote is valid and the pricing rules it was
   * made under still apply.
   */
  public Boolean isValidOffer(Commitment__c commitment) {
    return commitment.Status__c == 'OFFERED' &&
      !isExpiredOffer(commitment) &&
      (quote.ExpirationDate == null ||
      quote.ExpirationDate >= Date.today()) &&
      commitment.Policy_Rule__c == ruleNames;
  }

  public PolicyEngine.Context policyContext() {
    PolicyEngine.Context context = dealFacts();
    context.activeCommitments = new Map<String, Decimal>();
    for (Commitment__c commitment : commitments) {
      Decimal highest = context.activeCommitments.get(commitment.Type__c);
      if (
        (commitment.Status__c == 'ACCEPTED' || isValidOffer(commitment)) &&
        (highest == null || commitment.Value__c > highest)
      ) {
        context.activeCommitments.put(commitment.Type__c, commitment.Value__c);
      }
    }
    return context;
  }

  private PolicyEngine.Context dealFacts() {
    PolicyEngine.Context context = new PolicyEngine.Context();
    context.accountTier = quote.Opportunity.Account.Tier__c;
    context.dealAmount = quote.Subtotal;
    context.quoteExpiration = quote.ExpirationDate;
    context.currentDate = Date.today();
    context.rules = Pricing_Policy__mdt.getAll().values();
    context.productFamilies = new Set<String>();
    for (QuoteLineItem line : lines) {
      context.productFamilies.add(line.Product2.Family);
    }
    return context;
  }

  public static Boolean isExpiredOffer(Commitment__c commitment) {
    return commitment.Status__c == 'OFFERED' &&
      commitment.Expires_On__c < Date.today();
  }
}
