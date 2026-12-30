/** Rows refer to docs/decision-table.md. */
@IsTest
private class CommitmentLedgerTest {
  @IsTest
  static void acceptedDiscountIsAppliedToEveryLine() {
    Quote quote = newQuote();
    accept(quote, offer(quote, 'DISCOUNT_PCT', 10, 'OFFERED', 7));

    Assert.areEqual('DISCOUNT_PCT 10 ACCEPTED', TestDeals.commitments(quote.Id), 'K1');
    assertLineDiscount(quote, 10, 'K1');
    Assert.areEqual(
      'COMMITMENT_ACCEPTED',
      DealEvents.published[0].Event_Type__c,
      'K1'
    );
  }

  @IsTest
  static void acceptedPaymentTermsLeaveTheQuoteAlone() {
    Quote quote = newQuote();
    accept(quote, offer(quote, 'PAYMENT_TERMS_DAYS', 45, 'OFFERED', 7));

    Assert.areEqual('PAYMENT_TERMS_DAYS 45 ACCEPTED', TestDeals.commitments(quote.Id), 'K2');
    assertLineDiscount(quote, null, 'K2');
  }

  @IsTest
  static void unavailableOffersCannotBeAccepted() {
    Quote quote = newQuote();
    assertRefused('K3', quote.Opportunity.AccountId, offer(quote, 'DISCOUNT_PCT', 10, 'OFFERED', -1));
    assertRefused('K4', quote.Opportunity.AccountId, offer(quote, 'DISCOUNT_PCT', 10, 'REVOKED', 7));

    Id otherAccount = newQuote().Opportunity.AccountId;
    Commitment__c valid = offer(quote, 'DISCOUNT_PCT', 10, 'OFFERED', 7);
    assertRefused('other account', otherAccount, valid);
    assertRefused('no account', null, valid);

    Assert.areEqual(
      'DISCOUNT_PCT 10 OFFERED, DISCOUNT_PCT 10 REVOKED, DISCOUNT_PCT 10 OFFERED',
      TestDeals.commitments(quote.Id)
    );
    assertLineDiscount(quote, null, 'K3, K4');
  }

  @IsTest
  static void newAcceptanceReplacesTheOldOne() {
    Quote quote = newQuote();
    offer(quote, 'DISCOUNT_PCT', 10, 'ACCEPTED', 7);
    accept(quote, offer(quote, 'DISCOUNT_PCT', 12, 'OFFERED', 7));

    Assert.areEqual(
      'DISCOUNT_PCT 10 REVOKED, DISCOUNT_PCT 12 ACCEPTED',
      TestDeals.commitments(quote.Id),
      'K5'
    );
    assertLineDiscount(quote, 12, 'K5');
  }

  private static Quote newQuote() {
    return TestDeals.insertQuote(
      'Enterprise',
      20000,
      new List<String>{ 'Software', 'Services' }
    );
  }

  private static Commitment__c offer(
    Quote quote,
    String type,
    Decimal value,
    String status,
    Integer validDays
  ) {
    return TestDeals.insertCommitment(
      quote.Id,
      type,
      value,
      status,
      Date.today().addDays(validDays)
    );
  }

  private static void accept(Quote quote, Commitment__c commitment) {
    CommitmentLedger.accept(quote.Opportunity.AccountId, commitment.Id);
  }

  private static void assertRefused(
    String row,
    Id accountId,
    Commitment__c commitment
  ) {
    try {
      CommitmentLedger.accept(accountId, commitment.Id);
      Assert.fail(row + ': expected an error');
    } catch (CommitmentLedger.CommitmentException error) {
      Assert.isFalse(error.getMessage().contains('10'), row);
    }
  }

  private static void assertLineDiscount(
    Quote quote,
    Decimal expected,
    String row
  ) {
    for (QuoteLineItem line : [
      SELECT Discount
      FROM QuoteLineItem
      WHERE QuoteId = :quote.Id
    ]) {
      Assert.areEqual(expected, line.Discount, row);
    }
  }
}
