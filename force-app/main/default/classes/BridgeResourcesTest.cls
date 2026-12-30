/** Covers the REST resources that the bridge calls. */
@IsTest
private class BridgeResourcesTest {
  @IsTest
  static void factsListWhatTheAgentMayState() {
    Quote quote = newQuote();
    offer(quote, 10, 'OFFERED', 7);
    offer(quote, 9, 'OFFERED', -1);
    TestDeals.insertCommitment(quote.Id, 'PAYMENT_TERMS_DAYS', 45, 'ACCEPTED', Date.today());
    Approval_Request__c request = TestDeals.insertPending(quote.Id, 18, 1, 'SALES_MANAGER');

    QuoteFactsResource.Facts facts;
    System.runAs(bridgeUser()) {
      facts = facts(quote.Id, quote.Opportunity.AccountId);
    }

    Assert.areEqual('Test Quote', facts.quoteName);
    Assert.areEqual(20000, facts.total);
    Assert.areEqual(request.Id, facts.pendingRequestId);
    Assert.areEqual('DISCOUNT_PCT 10, PAYMENT_TERMS_DAYS 45', text(facts.committed));
    Assert.areEqual('DISCOUNT_PCT 18, FREE_MONTHS 1', text(facts.requested));
  }

  @IsTest
  static void factsKeepTheTermsOfADecidedRequest() {
    Quote quote = newQuote();
    Approval_Request__c request = TestDeals.insertPending(quote.Id, 18, null, 'SALES_MANAGER');
    update new Approval_Request__c(Id = request.Id, Status__c = 'REJECTED');

    QuoteFactsResource.Facts facts = facts(quote.Id, quote.Opportunity.AccountId);

    Assert.isNull(facts.pendingRequestId);
    Assert.areEqual('DISCOUNT_PCT 18', text(facts.requested));
  }

  @IsTest
  static void factsOfOtherAccountsAreNotFound() {
    Quote quote = newQuote();
    for (String accountId : new List<String>{ newQuote().Opportunity.AccountId, '', null }) {
      Assert.isNull(facts(quote.Id, accountId));
      Assert.areEqual(404, RestContext.response.statusCode);
    }
  }

  @IsTest
  static void decisionIsPassedOnAndRepeatsAreRefused() {
    Quote quote = newQuote();
    Approval_Request__c request = TestDeals.insertPending(quote.Id, 18, null, 'SALES_MANAGER');
    User bridge = bridgeUser();

    System.runAs(bridge) {
      Assert.areEqual(400, decide(request.Id, null).statusCode);
      Assert.areEqual(200, decide(request.Id, true).statusCode);
      Assert.areEqual(409, decide(request.Id, false).statusCode);
      Assert.areEqual(409, decide('not-an-id', true).statusCode);
    }
    Assert.areEqual('DISCOUNT_PCT 18 OFFERED', TestDeals.commitments(quote.Id));
  }

  private static User bridgeUser() {
    return TestDeals.insertUser(
      'bridge',
      'Minimum Access - Salesforce',
      'Deal_Desk_Bridge'
    );
  }

  private static Quote newQuote() {
    return TestDeals.insertQuote('Enterprise', 20000, new List<String>{ 'Software' });
  }

  private static void offer(Quote quote, Decimal value, String status, Integer days) {
    TestDeals.insertCommitment(quote.Id, 'DISCOUNT_PCT', value, status, Date.today().addDays(days));
  }

  private static QuoteFactsResource.Facts facts(Id quoteId, String accountId) {
    open('/deal-desk/facts/' + quoteId);
    if (accountId != null) {
      RestContext.request.addParameter('accountId', accountId);
    }
    return QuoteFactsResource.get();
  }

  private static RestResponse decide(String requestId, Boolean approve) {
    open('/deal-desk/approvals/' + requestId);
    RestContext.response.statusCode = 200;
    ApprovalDecisionResource.decide(approve);
    return RestContext.response;
  }

  private static void open(String uri) {
    RestContext.request = new RestRequest();
    RestContext.request.requestURI = uri;
    RestContext.response = new RestResponse();
  }

  private static String text(List<QuoteFactsResource.Terms> terms) {
    List<String> parts = new List<String>();
    for (QuoteFactsResource.Terms term : terms) {
      parts.add(term.type + ' ' + term.value.stripTrailingZeros().toPlainString());
    }
    return String.join(parts, ', ');
  }
}
