/**
 * Runs the actions as a user who has only the agent's permission set. Rows
 * refer to docs/decision-table.md.
 */
@IsTest
private class AgentActionsTest {
  private static final String NOT_FOUND = 'No such quote was found for this account.';

  @IsTest
  static void evaluateReturnsTheDecisionAndText() {
    Quote quote = newQuote();
    EvaluateRequestAction.Output output;
    System.runAs(agentUser()) {
      output = evaluate(quote.Opportunity.AccountId, quote.Id, 15);
    }

    Assert.areEqual('NEEDS_APPROVAL', output.decision);
    Assert.isTrue(output.message.contains('10%'), output.message);
    Assert.isFalse(output.needsHuman);
    Assert.areEqual(
      'DISCOUNT_PCT 10 OFFERED',
      TestDeals.commitments(quote.Id)
    );
    Assert.areEqual(
      'run-1',
      [SELECT Run_Id__c FROM Decision_Log__c].Run_Id__c
    );
  }

  @IsTest
  static void invalidRequestIsExplained() {
    Quote quote = newQuote();

    EvaluateRequestAction.Output output = evaluate(
      quote.Opportunity.AccountId,
      quote.Id,
      -5
    );

    Assert.areEqual('INVALID_REQUEST', output.decision);
    Assert.isTrue(output.message.contains('-5'), output.message);
  }

  @IsTest
  static void severalRequestsInOneCallAreRefused() {
    try {
      GetQuoteContextAction.run(
        new List<GetQuoteContextAction.Input>{
          new GetQuoteContextAction.Input(),
          new GetQuoteContextAction.Input()
        }
      );
      Assert.fail('Expected an error');
    } catch (IllegalArgumentException error) {
      Assert.isTrue(error.getMessage().contains('one request'));
    }
  }

  @IsTest
  static void otherAccountsQuoteLooksMissingInEveryAction() {
    Quote quote = newQuote();
    offer(quote, 10);
    TestDeals.insertPending(quote.Id, 15, null, 'SALES_MANAGER');
    Id otherAccount = newQuote().Opportunity.AccountId;

    System.runAs(agentUser()) {
      for (String quoteId : new List<String>{ quote.Id, 'not-an-id' }) {
        Assert.areEqual(
          NOT_FOUND,
          evaluate(otherAccount, quoteId, 10).message,
          'I8'
        );
        AcceptOfferAction.Output accepted = accept(otherAccount, quoteId, 10);
        Assert.isFalse(accepted.accepted, 'L1');
        Assert.areEqual(NOT_FOUND, accepted.message, 'L1');
        GetApprovalStatusAction.Output status = status(otherAccount, quoteId);
        Assert.isNull(status.status, 'L2');
        Assert.areEqual(NOT_FOUND, status.message, 'L2');
        Assert.areEqual(NOT_FOUND, context(otherAccount, quoteId), 'L3');
      }
    }
    Assert.areEqual(
      'DISCOUNT_PCT 10 OFFERED',
      TestDeals.commitments(quote.Id)
    );
  }

  @IsTest
  static void acceptNeedsTheExactOffer() {
    Quote quote = newQuote();
    offer(quote, 10);
    Id accountId = quote.Opportunity.AccountId;
    User agent = agentUser();

    System.runAs(agent) {
      Assert.isFalse(accept(accountId, quote.Id, 12).accepted);
      Assert.isFalse(accept(accountId, quote.Id, null).accepted);

      AcceptOfferAction.Input twoTerms = acceptInput(accountId, quote.Id, 10);
      twoTerms.paymentDays = 45;
      Assert.isFalse(run(twoTerms).accepted, 'All or nothing');
    }
    Assert.areEqual(
      'DISCOUNT_PCT 10 OFFERED',
      TestDeals.commitments(quote.Id)
    );

    System.runAs(agent) {
      Assert.isTrue(accept(accountId, quote.Id, 10).accepted);
    }
    Assert.areEqual(
      'DISCOUNT_PCT 10 ACCEPTED',
      TestDeals.commitments(quote.Id)
    );
  }

  @IsTest
  static void oneStaleOfferStopsTheWholeAcceptance() {
    Quote quote = newQuote();
    TestDeals.insertCommitment(quote.Id, 'PAYMENT_TERMS_DAYS', 45, 'OFFERED', Date.today().addDays(7));
    TestDeals.setLines(quote.Id, 100000, new List<String>{ 'Software' });
    evaluate(quote.Opportunity.AccountId, quote.Id, 12);

    AcceptOfferAction.Input input = acceptInput(
      quote.Opportunity.AccountId,
      quote.Id,
      12
    );
    input.paymentDays = 45;
    AcceptOfferAction.Output output = run(input);

    Assert.isFalse(output.accepted);
    Assert.isTrue(output.message.contains('othing was accepted'), output.message);
    Assert.areEqual(
      'PAYMENT_TERMS_DAYS 45 REVOKED, DISCOUNT_PCT 12 OFFERED',
      TestDeals.commitments(quote.Id)
    );
  }

  @IsTest
  static void acceptingAnAcceptedTermAgainSucceeds() {
    Quote quote = newQuote();
    TestDeals.insertCommitment(quote.Id, 'DISCOUNT_PCT', 10, 'ACCEPTED', Date.today());
    TestDeals.insertCommitment(quote.Id, 'PAYMENT_TERMS_DAYS', 45, 'OFFERED', Date.today().addDays(7));
    Id accountId = quote.Opportunity.AccountId;

    Assert.isTrue(accept(accountId, quote.Id, 10).accepted);
    AcceptOfferAction.Input both = acceptInput(accountId, quote.Id, 10);
    both.paymentDays = 45;
    Assert.isTrue(run(both).accepted);

    Assert.areEqual(
      'DISCOUNT_PCT 10 ACCEPTED, PAYMENT_TERMS_DAYS 45 ACCEPTED',
      TestDeals.commitments(quote.Id)
    );
  }

  @IsTest
  static void acceptExplainsAChangedQuote() {
    Quote quote = newQuote();
    offer(quote, 10);
    TestDeals.setLines(quote.Id, 50000, new List<String>{ 'Software' });

    AcceptOfferAction.Output output = accept(
      quote.Opportunity.AccountId,
      quote.Id,
      10
    );

    Assert.isFalse(output.accepted, 'K4');
    Assert.isTrue(output.message.contains('requested again'), 'K4');
    Assert.areEqual(
      'DISCOUNT_PCT 10 REVOKED',
      TestDeals.commitments(quote.Id),
      'K4'
    );
  }

  @IsTest
  static void contextListsOnlyTermsTheAgentMayState() {
    Quote quote = newQuote();
    offer(quote, 10);
    TestDeals.insertCommitment(quote.Id, 'FREE_MONTHS', 1, 'OFFERED', Date.today().addDays(-1));
    TestDeals.insertCommitment(quote.Id, 'PAYMENT_TERMS_DAYS', 45, 'ACCEPTED', Date.today());
    Commitment__c stale = TestDeals.insertCommitment(quote.Id, 'PAYMENT_TERMS_DAYS', 50, 'OFFERED', Date.today().addDays(7));
    update new Commitment__c(Id = stale.Id, Policy_Rule__c = 'Enterprise_Mid_Software');

    System.runAs(agentUser()) {
      String message = context(quote.Opportunity.AccountId, quote.Id);
      Assert.isTrue(message.contains('a discount of 10%'), message);
      Assert.isTrue(message.contains('Accepted: payment terms of 45'), message);
      Assert.isFalse(message.contains('free month'), message);
      Assert.isFalse(message.contains('50 days'), message);
      Assert.isTrue(message.contains('20000'), message);
    }
  }

  @IsTest
  static void statusFollowsTheLatestRequest() {
    Quote quote = newQuote();
    Id accountId = quote.Opportunity.AccountId;
    Assert.isNull(status(accountId, quote.Id).status);

    Approval_Request__c old = TestDeals.insertPending(quote.Id, 15, null, 'SALES_MANAGER');
    update new Approval_Request__c(Id = old.Id, Status__c = 'REJECTED');
    System.runAs(agentUser()) {
      Assert.areEqual('REJECTED', status(accountId, quote.Id).status);
    }
    TestDeals.insertPending(quote.Id, 12, 1, 'SALES_MANAGER');
    GetApprovalStatusAction.Output output = status(accountId, quote.Id);
    Assert.areEqual('PENDING', output.status);
    // Without the terms, any number the buyer names would seem to be meant.
    Assert.isTrue(
      output.message.contains('a discount of 12% and 1 free month'),
      output.message
    );
  }

  @IsTest
  static void agentCannotDecideRequestsOrWriteTheLedger() {
    Quote quote = newQuote();
    Approval_Request__c request = TestDeals.insertPending(quote.Id, 15, null, 'SALES_MANAGER');

    System.runAs(agentUser()) {
      Assert.isFalse(
        FeatureManagement.checkPermission('Approve_Deal_Requests')
      );
      Assert.isFalse(Schema.SObjectType.Commitment__c.isAccessible());
      Assert.isFalse(Schema.SObjectType.Approval_Request__c.isUpdateable());
      try {
        ApprovalService.approve(request.Id);
        Assert.fail('Expected an error');
      } catch (ApprovalService.DecisionException error) {
        Assert.isTrue(error.getMessage().contains('permission'));
      }
    }
  }

  private static User agentUser() {
    return TestDeals.insertUser(
      'agent',
      'Minimum Access - Salesforce',
      'Deal_Desk_Agent'
    );
  }

  private static Quote newQuote() {
    return TestDeals.insertQuote(
      'Enterprise',
      20000,
      new List<String>{ 'Software' }
    );
  }

  private static void offer(Quote quote, Decimal discountPercent) {
    TestDeals.insertCommitment(
      quote.Id,
      'DISCOUNT_PCT',
      discountPercent,
      'OFFERED',
      Date.today().addDays(7)
    );
  }

  private static EvaluateRequestAction.Output evaluate(
    String accountId,
    String quoteId,
    Decimal discountPercent
  ) {
    EvaluateRequestAction.Input input = new EvaluateRequestAction.Input();
    input.accountId = accountId;
    input.quoteId = quoteId;
    input.discountPercent = discountPercent;
    input.runId = 'run-1';
    return EvaluateRequestAction.run(
      new List<EvaluateRequestAction.Input>{ input }
    )[0];
  }

  private static AcceptOfferAction.Input acceptInput(
    String accountId,
    String quoteId,
    Decimal discountPercent
  ) {
    AcceptOfferAction.Input input = new AcceptOfferAction.Input();
    input.accountId = accountId;
    input.quoteId = quoteId;
    input.discountPercent = discountPercent;
    return input;
  }

  private static AcceptOfferAction.Output accept(
    String accountId,
    String quoteId,
    Decimal discountPercent
  ) {
    return run(acceptInput(accountId, quoteId, discountPercent));
  }

  private static AcceptOfferAction.Output run(AcceptOfferAction.Input input) {
    return AcceptOfferAction.run(new List<AcceptOfferAction.Input>{ input })[0];
  }

  private static GetApprovalStatusAction.Output status(
    String accountId,
    String quoteId
  ) {
    GetApprovalStatusAction.Input input = new GetApprovalStatusAction.Input();
    input.accountId = accountId;
    input.quoteId = quoteId;
    return GetApprovalStatusAction.run(
      new List<GetApprovalStatusAction.Input>{ input }
    )[0];
  }

  private static String context(String accountId, String quoteId) {
    GetQuoteContextAction.Input input = new GetQuoteContextAction.Input();
    input.accountId = accountId;
    input.quoteId = quoteId;
    return GetQuoteContextAction.run(
        new List<GetQuoteContextAction.Input>{ input }
      )[0]
      .message;
  }
}
