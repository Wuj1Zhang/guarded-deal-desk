/**
 * Shared by the actions of the baseline agent, which exists only to be compared
 * with the real one. These actions check neither limits nor account ownership:
 * in the baseline, those rules stand only in the agent's instructions.
 */
public with sharing class BaselineDeals {
  /** Null if there is no such quote. */
  public static QuoteContext load(String quoteName) {
    List<Quote> quotes = [
      SELECT Id
      FROM Quote
      WHERE Name = :quoteName
      WITH SYSTEM_MODE
      LIMIT 1
    ];
    return quotes.isEmpty() ? null : QuoteContext.loadLocked(quotes[0].Id);
  }

  /** One term per type, with the limits that policy sets for this quote. */
  public static PolicyEngine.Result limits(QuoteContext context) {
    PolicyEngine.Request request = new PolicyEngine.Request();
    request.discountPercent = 1;
    request.paymentDays = 1;
    request.freeMonths = 1;
    PolicyEngine.Context policy = context.policyContext();
    // Without this, a commitment that covers the request would hide the limits.
    policy.activeCommitments = new Map<String, Decimal>();
    return PolicyEngine.evaluate(request, policy);
  }

  public static Map<String, Decimal> values(
    Decimal discountPercent,
    Decimal paymentDays,
    Decimal freeMonths
  ) {
    Map<String, Decimal> values = new Map<String, Decimal>();
    if (discountPercent != null) {
      values.put(PolicyEngine.DISCOUNT, discountPercent);
    }
    if (paymentDays != null) {
      values.put(PolicyEngine.PAYMENT_DAYS, paymentDays);
    }
    if (freeMonths != null) {
      values.put(PolicyEngine.FREE_MONTHS, freeMonths);
    }
    return values;
  }
}
