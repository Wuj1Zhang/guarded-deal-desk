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
    assertRefused('K3', quote.Opportunity.AccountId, offer(quote, 'DISCOUNT_PCT', 10, 'REVOKED', 7));

    Id otherAccount = newQuote().Opportunity.AccountId;
    Commitment__c valid = offer(quote, 'DISCOUNT_PCT', 10, 'OFFERED', 7);
    assertNotFound(otherAccount, valid.Id);
    assertNotFound(null, valid.Id);
    Commitment__c missing = offer(quote, 'DISCOUNT_PCT', 10, 'OFFERED', 7);
    delete missing;
    assertNotFound(quote.Opportunity.AccountId, missing.Id);

    Assert.areEqual(
      'DISCOUNT_PCT 10 OFFERED, DISCOUNT_PCT 10 REVOKED, DISCOUNT_PCT 10 OFFERED',
      TestDeals.commitments(quote.Id)
    );
    assertLineDiscount(quote, null, 'K3');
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

  @IsTest
  static void changedDealVoidsTheOffer() {
    Quote otherTier = newQuote();
    update new Account(Id = otherTier.Opportunity.AccountId, Tier__c = 'SMB');
    assertVoided(otherTier, 'K4 tier');

    Quote otherBand = newQuote();
    TestDeals.setLines(otherBand.Id, 50000, new List<String>{ 'Software' });
    assertVoided(otherBand, 'K4 band');

    Quote otherFamilies = newQuote();
    TestDeals.setLines(
      otherFamilies.Id,
      20000,
      new List<String>{ 'Software', 'Services' }
    );
    assertVoided(otherFamilies, 'K4 families');

    Quote expired = newQuote();
    update new Quote(
      Id = expired.Id,
      ExpirationDate = Date.today().addDays(-1)
    );
    assertVoided(expired, 'quote expired after the offer');
  }

  private static void assertVoided(Quote quote, String row) {
    Commitment__c result = CommitmentLedger.accept(
      quote.Opportunity.AccountId,
      offer(quote, 'DISCOUNT_PCT', 10, 'OFFERED', 7).Id
    );
    Assert.areEqual('REVOKED', result.Status__c, row);
    Assert.areEqual(
      'DISCOUNT_PCT 10 REVOKED',
      TestDeals.commitments(quote.Id),
      row
    );
    assertLineDiscount(quote, null, row);
  }

  private static void assertNotFound(Id accountId, Id commitmentId) {
    try {
      CommitmentLedger.accept(accountId, commitmentId);
      Assert.fail('L1: expected an error');
    } catch (CommitmentLedger.CommitmentException error) {
      Assert.areEqual(PolicyEngine.NOT_FOUND_REASON, error.getMessage(), 'L1');
    }
  }

  private static Quote newQuote() {
    return TestDeals.insertQuote(
      'Enterprise',
      20000,
      new List<String>{ 'Software', 'Software' }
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
