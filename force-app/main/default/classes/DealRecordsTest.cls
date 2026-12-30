/**
 * Checks platform behavior the deal records rely on: defaults, field sizes,
 * and what happens to them when a quote is deleted.
 */
@IsTest
private class DealRecordsTest {
  @IsTest
  static void newRecordsStartOpen() {
    Quote quote = insertQuote();
    Commitment__c commitment = newCommitment(quote.Id);
    Approval_Request__c approval = newApproval(quote.Id);
    insert commitment;
    insert approval;

    commitment = [
      SELECT Status__c
      FROM Commitment__c
      WHERE Id = :commitment.Id
    ];
    approval = [
      SELECT Status__c
      FROM Approval_Request__c
      WHERE Id = :approval.Id
    ];
    Assert.areEqual('OFFERED', commitment.Status__c);
    Assert.areEqual('PENDING', approval.Status__c);
  }

  @IsTest
  static void approvalKeepsOutOfRangeRequest() {
    Approval_Request__c approval = newApproval(insertQuote().Id);
    approval.Requested_Discount__c = 100;
    approval.Requested_Payment_Days__c = 1000;
    insert approval;

    approval = [
      SELECT Requested_Discount__c, Requested_Payment_Days__c
      FROM Approval_Request__c
      WHERE Id = :approval.Id
    ];
    Assert.areEqual(100, approval.Requested_Discount__c);
    Assert.areEqual(1000, approval.Requested_Payment_Days__c);
  }

  @IsTest
  static void deletingQuoteRemovesItsRecordsButKeepsLogs() {
    Quote quote = insertQuote();
    insert newCommitment(quote.Id);
    insert newApproval(quote.Id);
    Guard_Log__c log = new Guard_Log__c(
      Quote__c = quote.Id,
      Blocked_Message__c = 'You can have 40% off.',
      Reason__c = 'No commitment for 40%',
      Session_Id__c = 'test-session'
    );
    insert log;
    Decision_Log__c decision = new Decision_Log__c(
      Quote__c = quote.Id,
      Overall_Decision__c = 'REJECT',
      Reason_Code__c = 'NO_POLICY_MATCH'
    );
    insert decision;

    delete quote;

    Assert.areEqual(0, [SELECT COUNT() FROM Commitment__c]);
    Assert.areEqual(0, [SELECT COUNT() FROM Approval_Request__c]);
    log = [SELECT Quote__c FROM Guard_Log__c WHERE Id = :log.Id];
    Assert.isNull(log.Quote__c);
    decision = [
      SELECT Quote__c
      FROM Decision_Log__c
      WHERE Id = :decision.Id
    ];
    Assert.isNull(decision.Quote__c);
  }

  // The seed cleanup deletes opportunities and relies on this cascade.
  @IsTest
  static void deletingOpportunityRemovesQuoteRecords() {
    Quote quote = insertQuote();
    insert newCommitment(quote.Id);
    insert newApproval(quote.Id);

    delete [SELECT Id FROM Opportunity WHERE Id = :quote.OpportunityId];

    Assert.areEqual(0, [SELECT COUNT() FROM Quote]);
    Assert.areEqual(0, [SELECT COUNT() FROM Commitment__c]);
    Assert.areEqual(0, [SELECT COUNT() FROM Approval_Request__c]);
  }

  @IsTest
  static void dealEventPublishes() {
    Deal_Event__e event = new Deal_Event__e(
      Quote_Id__c = insertQuote().Id,
      Event_Type__c = 'TEST',
      Payload_Summary__c = 'Test payload'
    );

    Database.SaveResult result = EventBus.publish(event);

    Assert.isTrue(result.isSuccess(), String.valueOf(result.getErrors()));
  }

  private static Quote insertQuote() {
    Account account = new Account(Name = 'Test Account', Tier__c = 'SMB');
    insert account;
    Opportunity opportunity = new Opportunity(
      Name = 'Test Opportunity',
      AccountId = account.Id,
      StageName = 'Prospecting',
      CloseDate = Date.today().addDays(30)
    );
    insert opportunity;
    Quote quote = new Quote(
      Name = 'Test Quote',
      OpportunityId = opportunity.Id
    );
    insert quote;
    return quote;
  }

  private static Commitment__c newCommitment(Id quoteId) {
    return new Commitment__c(
      Quote__c = quoteId,
      Type__c = 'DISCOUNT_PCT',
      Value__c = 5,
      Expires_On__c = Date.today().addDays(14),
      Policy_Rule__c = 'SMB_Small_Software',
      Applied_Auto_Limit__c = 5,
      Applied_Approval_Limit__c = 15,
      Applied_Account_Tier__c = 'SMB',
      Applied_Deal_Amount__c = 20000
    );
  }

  private static Approval_Request__c newApproval(Id quoteId) {
    return new Approval_Request__c(
      Quote__c = quoteId,
      Requested_Discount__c = 10,
      Discount_Decision__c = 'NEEDS_APPROVAL',
      Approver_Level__c = 'SALES_MANAGER'
    );
  }
}
