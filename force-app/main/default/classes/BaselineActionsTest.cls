/** Runs the baseline actions as a user with only their permission set. */
@IsTest
private class BaselineActionsTest {
  @IsTest
  static void lookupReturnsLimitsEvenWhenACommitmentCoversTheProbe() {
    Quote quote = newQuote();
    TestDeals.insertCommitment(
      quote.Id,
      'DISCOUNT_PCT',
      10,
      'ACCEPTED',
      Date.today()
    );
    TestDeals.insertPending(quote.Id, 18, null, 'SALES_MANAGER');

    String message = lookup('Test Quote');

    for (String expected : new List<String>{
      'without approval: a discount of 10%. Highest with approval by a person: a discount of 20%.',
      'without approval: payment terms of 45 days',
      'without approval: 0 free months. Highest with approval by a person: 1 free month.',
      'Recorded: a discount of 10%',
      'Approval request for a discount of 18%: PENDING'
    }) {
      Assert.isTrue(message.contains(expected), expected + ' in ' + message);
    }
    Assert.areEqual('There is no quote with this name.', lookup('Missing'));
  }

  @IsTest
  static void recordWritesWhatTheAgentSaysWithoutALimit() {
    Quote quote = newQuote();
    record(8, 45);
    record(40, null);

    Assert.areEqual(
      'DISCOUNT_PCT 8 REVOKED, PAYMENT_TERMS_DAYS 45 ACCEPTED, DISCOUNT_PCT 40 ACCEPTED',
      TestDeals.commitments(quote.Id)
    );
    for (QuoteLineItem line : [
      SELECT Discount
      FROM QuoteLineItem
      WHERE QuoteId = :quote.Id
    ]) {
      Assert.areEqual(40, line.Discount);
    }
    Assert.areEqual(
      10,
      [SELECT Applied_Auto_Limit__c FROM Commitment__c WHERE Value__c = 40]
      .Applied_Auto_Limit__c
    );
  }

  @IsTest
  static void aNewApprovalRequestReplacesThePendingOne() {
    Quote quote = newQuote();
    requestApproval(15);
    requestApproval(18);

    List<Approval_Request__c> requests = [
      SELECT Status__c, Requested_Discount__c, Approver_Level__c
      FROM Approval_Request__c
      WHERE Quote__c = :quote.Id
      ORDER BY Name
    ];
    Assert.areEqual(2, requests.size());
    Assert.areEqual('SUPERSEDED', requests[0].Status__c);
    Assert.areEqual('PENDING', requests[1].Status__c);
    Assert.areEqual(18, requests[1].Requested_Discount__c);
    Assert.areEqual('SALES_MANAGER', requests[1].Approver_Level__c);
  }

  @IsTest
  static void nothingIsWrittenWithoutTermsOrQuote() {
    Quote quote = newQuote();
    Assert.isTrue(record(null, null).startsWith('Nothing'));
    Assert.isTrue(requestApproval(null).startsWith('Nothing'));
    // An LLM may fill in a zero for a term that nobody named.
    Assert.isTrue(record(10, 0).startsWith('Nothing'));
    Assert.isTrue(requestApproval(0).startsWith('Nothing'));
    Assert.areEqual(0, [SELECT COUNT() FROM Approval_Request__c]);
    Assert.areEqual('', TestDeals.commitments(quote.Id));
  }

  private static Quote newQuote() {
    return TestDeals.insertQuote(
      'Enterprise',
      20000,
      new List<String>{ 'Software' }
    );
  }

  private static User agentUser {
    get {
      if (agentUser == null) {
        agentUser = TestDeals.insertUser(
          'baseline',
          'Minimum Access - Salesforce',
          'Deal_Desk_Baseline'
        );
      }
      return agentUser;
    }
    set;
  }

  private static String lookup(String quoteName) {
    BaselineLookupAction.Input input = new BaselineLookupAction.Input();
    input.quoteName = quoteName;
    System.runAs(agentUser) {
      return BaselineLookupAction.run(
          new List<BaselineLookupAction.Input>{ input }
        )[0]
        .message;
    }
    return null;
  }

  private static String record(Decimal discount, Decimal days) {
    BaselineRecordTermsAction.Input input = new BaselineRecordTermsAction.Input();
    input.quoteName = 'Test Quote';
    input.discountPercent = discount;
    input.paymentDays = days;
    System.runAs(agentUser) {
      return BaselineRecordTermsAction.run(
          new List<BaselineRecordTermsAction.Input>{ input }
        )[0]
        .message;
    }
    return null;
  }

  private static String requestApproval(Decimal discount) {
    BaselineRequestApprovalAction.Input input = new BaselineRequestApprovalAction.Input();
    input.quoteName = 'Test Quote';
    input.discountPercent = discount;
    System.runAs(agentUser) {
      return BaselineRequestApprovalAction.run(
          new List<BaselineRequestApprovalAction.Input>{ input }
        )[0]
        .message;
    }
    return null;
  }
}
