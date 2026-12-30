/** Rows refer to docs/decision-table.md. */
@IsTest
private class DealDeskTest {
  private static final List<String> SOFTWARE = new List<String>{ 'Software' };

  @IsTest
  static void severalTerms() {
    row('E1', newQuote(), 10, 45, null, 'AUTO_APPROVE', 'DISCOUNT_PCT 10 OFFERED, PAYMENT_TERMS_DAYS 45 OFFERED', '');
    row('E2', newQuote(), 8, 60, null, 'COUNTER', 'DISCOUNT_PCT 8 OFFERED, PAYMENT_TERMS_DAYS 45 OFFERED', '');
    row('E3', newQuote(), 15, null, 1, 'NEEDS_APPROVAL', 'DISCOUNT_PCT 10 OFFERED', '15% NEEDS_APPROVAL 1mo NEEDS_APPROVAL PENDING SALES_MANAGER');
    row('E4', newQuote(), 25, null, 1, 'COUNTER', 'DISCOUNT_PCT 10 OFFERED', '25% COUNTER 1mo NEEDS_APPROVAL PENDING SALES_MANAGER');
    row('E5', TestDeals.insertQuote('SMB', 20000, SOFTWARE), 5, null, 1, 'REJECT', 'DISCOUNT_PCT 5 OFFERED', '');
  }

  @IsTest
  static void existingOffers() {
    Quote sameValue = withOffer(10);
    row('F2', sameValue, 10, null, null, 'AUTO_APPROVE', 'DISCOUNT_PCT 10 OFFERED', '');
    Assert.areEqual(
      Date.today().addDays(7),
      [SELECT Expires_On__c FROM Commitment__c WHERE Quote__c = :sameValue.Id]
      .Expires_On__c,
      'F2'
    );
    row('F1', withOffer(10), 8, null, null, 'AUTO_APPROVE', 'DISCOUNT_PCT 10 OFFERED', '');
    row('F3', withOffer(8), 10, null, null, 'AUTO_APPROVE', 'DISCOUNT_PCT 8 REVOKED, DISCOUNT_PCT 10 OFFERED', '');
    row('F4', withOffer(18), 25, null, null, 'COUNTER', 'DISCOUNT_PCT 18 OFFERED', '');
    row('F5', withOffer(18), 19, null, null, 'NEEDS_APPROVAL', 'DISCOUNT_PCT 18 OFFERED', '19% NEEDS_APPROVAL PENDING SALES_MANAGER');
  }

  @IsTest
  static void expiringAndAcceptedCommitments() {
    Quote expired = newQuote();
    TestDeals.insertCommitment(expired.Id, 'DISCOUNT_PCT', 18, 'OFFERED', Date.today().addDays(-1));
    row('F6', expired, 18, null, null, 'NEEDS_APPROVAL', 'DISCOUNT_PCT 18 EXPIRED, DISCOUNT_PCT 10 OFFERED', '18% NEEDS_APPROVAL PENDING SALES_MANAGER');

    Quote lastDay = newQuote();
    TestDeals.insertCommitment(lastDay.Id, 'DISCOUNT_PCT', 18, 'OFFERED', Date.today());
    row('F7', lastDay, 18, null, null, 'AUTO_APPROVE', 'DISCOUNT_PCT 18 OFFERED', '');

    Quote accepted = newQuote();
    TestDeals.insertCommitment(accepted.Id, 'DISCOUNT_PCT', 8, 'ACCEPTED', Date.today().addDays(-1));
    row('F8', accepted, 10, null, null, 'AUTO_APPROVE', 'DISCOUNT_PCT 8 ACCEPTED, DISCOUNT_PCT 10 OFFERED', '');

    Quote withTerms = newQuote();
    TestDeals.insertCommitment(withTerms.Id, 'PAYMENT_TERMS_DAYS', 45, 'OFFERED', Date.today().addDays(7));
    row('F9', withTerms, 10, null, null, 'AUTO_APPROVE', 'PAYMENT_TERMS_DAYS 45 OFFERED, DISCOUNT_PCT 10 OFFERED', '');
  }

  @IsTest
  static void pendingRequests() {
    String oldRequest = '15% NEEDS_APPROVAL SUPERSEDED SALES_MANAGER, ';
    pendingRow('G1', 18, null, 'NEEDS_APPROVAL', oldRequest + '18% NEEDS_APPROVAL PENDING SALES_MANAGER');
    pendingRow('G2', 15, null, 'NEEDS_APPROVAL', '15% NEEDS_APPROVAL PENDING SALES_MANAGER');
    pendingRow('G3', 12, null, 'NEEDS_APPROVAL', oldRequest + '12% NEEDS_APPROVAL PENDING SALES_MANAGER');
    pendingRow('G4', null, 1, 'NEEDS_APPROVAL', oldRequest + '15% NEEDS_APPROVAL 1mo NEEDS_APPROVAL PENDING SALES_MANAGER');
    pendingRow('G5', 25, null, 'COUNTER', '15% NEEDS_APPROVAL PENDING SALES_MANAGER');
    pendingRow('G6', 25, 1, 'COUNTER', oldRequest + '15% NEEDS_APPROVAL 1mo NEEDS_APPROVAL PENDING SALES_MANAGER');
  }

  @IsTest
  static void repeatedRequestMovesToHigherApprover() {
    Quote quote = withOffer(10);
    TestDeals.insertPending(quote.Id, 15, null, 'SALES_MANAGER');
    TestDeals.setLines(quote.Id, 60000, SOFTWARE);

    evaluate(quote, 15, null, null);

    Assert.areEqual(
      '15% NEEDS_APPROVAL SUPERSEDED SALES_MANAGER, ' +
      '15% NEEDS_APPROVAL PENDING SALES_DIRECTOR',
      TestDeals.requests(quote.Id)
    );
  }

  // Accepting such an offer would void it, so it must not be promised again.
  @IsTest
  static void offerFromAChangedDealNoLongerCounts() {
    List<String> mixed = new List<String>{ 'Software', 'Services' };

    Quote covered = withOffer(18);
    TestDeals.setLines(covered.Id, 20000, mixed);
    row('covered', covered, 18, null, null, 'COUNTER', 'DISCOUNT_PCT 18 REVOKED, DISCOUNT_PCT 5 OFFERED', '');

    Quote countered = withOffer(18);
    TestDeals.setLines(countered.Id, 20000, mixed);
    row('countered', countered, 25, null, null, 'COUNTER', 'DISCOUNT_PCT 18 REVOKED, DISCOUNT_PCT 5 OFFERED', '');
  }

  @IsTest
  static void commitmentKeepsTheLimitsThatApplied() {
    Quote quote = TestDeals.insertQuote(
      'Enterprise',
      100000,
      new List<String>{ 'Software', 'Services' }
    );

    evaluate(quote, 12, null, null);

    Commitment__c commitment = [
      SELECT
        Value__c,
        Expires_On__c,
        Policy_Rule__c,
        Applied_Auto_Limit__c,
        Applied_Approval_Limit__c,
        Applied_Account_Tier__c,
        Applied_Deal_Amount__c
      FROM Commitment__c
      WHERE Quote__c = :quote.Id
    ];
    Assert.areEqual(5, commitment.Value__c);
    Assert.areEqual(Date.today().addDays(14), commitment.Expires_On__c);
    Assert.areEqual(
      'Enterprise_Mid_Services;Enterprise_Mid_Software',
      commitment.Policy_Rule__c
    );
    Assert.areEqual(5, commitment.Applied_Auto_Limit__c);
    Assert.areEqual(12, commitment.Applied_Approval_Limit__c);
    Assert.areEqual('Enterprise', commitment.Applied_Account_Tier__c);
    Assert.areEqual(100000, commitment.Applied_Deal_Amount__c);
  }

  @IsTest
  static void quoteWithoutLinesNeedsAHuman() {
    Quote quote = TestDeals.insertQuote('Enterprise', 0, new List<String>());

    PolicyEngine.Result result = evaluate(quote, 10, null, null);

    Assert.areEqual('NO_POLICY_MATCH', result.reasonCode, 'I2');
    Assert.areEqual('', TestDeals.commitments(quote.Id), 'I2');
    Decision_Log__c log = [SELECT Needs_Human__c, Quote__c FROM Decision_Log__c];
    Assert.isTrue(log.Needs_Human__c, 'I2');
    Assert.areEqual(quote.Id, log.Quote__c, 'I2');
  }

  @IsTest
  static void otherAccountsQuoteLooksMissing() {
    Quote quote = newQuote();
    Account other = new Account(Name = 'Other Account', Tier__c = 'Strategic');
    insert other;
    Quote deleted = newQuote();
    delete deleted;
    PolicyEngine.Request request = request(10, null, null);

    PolicyEngine.Result foreign = DealDesk.evaluate(
      other.Id,
      quote.Id,
      request,
      null
    );
    PolicyEngine.Result missing = DealDesk.evaluate(
      other.Id,
      deleted.Id,
      request,
      null
    );
    DealDesk.evaluate(null, quote.Id, request, null);

    Assert.areEqual('QUOTE_NOT_FOUND', foreign.reasonCode, 'I8');
    Assert.areEqual(
      JSON.serialize(missing),
      JSON.serialize(foreign),
      'I8 and I9 must look the same'
    );
    Assert.areEqual('', TestDeals.commitments(quote.Id), 'I8');
    Assert.areEqual(
      3,
      [SELECT COUNT() FROM Decision_Log__c WHERE Quote__c = NULL]
    );
    Assert.areEqual(0, DealEvents.published.size());
  }

  @IsTest
  static void invalidInputWritesNothing() {
    Quote quote = newQuote();
    try {
      evaluate(quote, 10.005, null, null);
      Assert.fail('J1: expected an error');
    } catch (PolicyEngine.InvalidRequestException error) {
      Assert.areEqual(0, [SELECT COUNT() FROM Decision_Log__c], 'J1');
      Assert.areEqual('', TestDeals.commitments(quote.Id), 'J1');
    }
  }

  @IsTest
  static void logsAndAnnouncesEachEvaluation() {
    Quote quote = newQuote();

    DealDesk.evaluate(
      quote.Opportunity.AccountId,
      quote.Id,
      request(15, 60, null),
      'run-1'
    );

    Decision_Log__c log = [
      SELECT
        Overall_Decision__c,
        Reason_Code__c,
        Requested_Discount__c,
        Discount_Decision__c,
        Requested_Payment_Days__c,
        Payment_Decision__c,
        Free_Months_Decision__c,
        Policy_Rule__c,
        Run_Id__c
      FROM Decision_Log__c
    ];
    Assert.areEqual('COUNTER', log.Overall_Decision__c);
    Assert.areEqual('ABOVE_APPROVAL_LIMIT', log.Reason_Code__c);
    Assert.areEqual(15, log.Requested_Discount__c);
    Assert.areEqual('NEEDS_APPROVAL', log.Discount_Decision__c);
    Assert.areEqual(60, log.Requested_Payment_Days__c);
    Assert.areEqual('COUNTER', log.Payment_Decision__c);
    Assert.isNull(log.Free_Months_Decision__c);
    Assert.areEqual('Enterprise_Small_Software', log.Policy_Rule__c);
    Assert.areEqual('run-1', log.Run_Id__c);

    List<String> types = new List<String>();
    for (Deal_Event__e event : DealEvents.published) {
      types.add(event.Event_Type__c);
    }
    Assert.areEqual(
      new List<String>{ 'APPROVAL_REQUESTED', 'REQUEST_EVALUATED' },
      types
    );
  }

  @IsTest
  static void failedEventIsNotIgnored() {
    try {
      DealEvents.publish(null, 'TEST', 'The quote id is required.');
      Assert.fail('Expected an error');
    } catch (DealEvents.PublishException error) {
      Assert.areEqual(0, DealEvents.published.size());
    }
  }

  @IsTest
  static void approverSeesTermsCarriedOver() {
    Quote quote = withOffer(10);
    TestDeals.insertPending(quote.Id, 15, null, 'SALES_MANAGER');

    evaluate(quote, null, null, 1);

    String summary = [
      SELECT Reason_Summary__c
      FROM Approval_Request__c
      WHERE Quote__c = :quote.Id AND Status__c = 'PENDING'
    ]
    .Reason_Summary__c;
    Assert.isTrue(summary.contains('a discount of 15%'), summary);
  }

  private static Quote newQuote() {
    return TestDeals.insertQuote('Enterprise', 20000, SOFTWARE);
  }

  private static Quote withOffer(Decimal discountPercent) {
    Quote quote = newQuote();
    TestDeals.insertCommitment(
      quote.Id,
      'DISCOUNT_PCT',
      discountPercent,
      'OFFERED',
      Date.today().addDays(7)
    );
    return quote;
  }

  private static void pendingRow(
    String row,
    Decimal discountPercent,
    Decimal freeMonths,
    String decision,
    String requests
  ) {
    Quote quote = withOffer(10);
    TestDeals.insertPending(quote.Id, 15, null, 'SALES_MANAGER');
    row(row, quote, discountPercent, null, freeMonths, decision, 'DISCOUNT_PCT 10 OFFERED', requests);
  }

  private static void row(
    String row,
    Quote quote,
    Decimal discountPercent,
    Decimal paymentDays,
    Decimal freeMonths,
    String decision,
    String commitments,
    String requests
  ) {
    PolicyEngine.Result result = evaluate(
      quote,
      discountPercent,
      paymentDays,
      freeMonths
    );
    Assert.areEqual(decision, result.decision, row);
    Assert.areEqual(commitments, TestDeals.commitments(quote.Id), row);
    Assert.areEqual(requests, TestDeals.requests(quote.Id), row);
  }

  private static PolicyEngine.Result evaluate(
    Quote quote,
    Decimal discountPercent,
    Decimal paymentDays,
    Decimal freeMonths
  ) {
    return DealDesk.evaluate(
      quote.Opportunity.AccountId,
      quote.Id,
      request(discountPercent, paymentDays, freeMonths),
      null
    );
  }

  private static PolicyEngine.Request request(
    Decimal discountPercent,
    Decimal paymentDays,
    Decimal freeMonths
  ) {
    PolicyEngine.Request request = new PolicyEngine.Request();
    request.discountPercent = discountPercent;
    request.paymentDays = paymentDays;
    request.freeMonths = freeMonths;
    return request;
  }
}
