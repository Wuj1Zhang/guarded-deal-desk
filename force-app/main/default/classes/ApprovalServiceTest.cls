/** Rows refer to docs/decision-table.md. */
@IsTest
private class ApprovalServiceTest {
  private static final List<String> SOFTWARE = new List<String>{ 'Software' };
  private static final List<String> MIXED = new List<String>{
    'Software',
    'Services'
  };
  private static final String ONLY_OLD_OFFER = 'DISCOUNT_PCT 10 OFFERED';
  private static final String APPROVED_OFFER = 'DISCOUNT_PCT 10 REVOKED, DISCOUNT_PCT 18 OFFERED';

  private static User approver {
    get {
      if (approver == null) {
        approver = insertUser('approver');
        System.runAs(new User(Id = UserInfo.getUserId())) {
          insert new PermissionSetAssignment(
            AssigneeId = approver.Id,
            PermissionSetId = [
              SELECT Id
              FROM PermissionSet
              WHERE Name = 'Deal_Desk_Admin'
            ]
            .Id
          );
        }
      }
      return approver;
    }
    set;
  }

  @IsTest
  static void approveCommitsTheRequestedValue() {
    Approval_Request__c request = pending(null, 'SALES_MANAGER');

    approve('H1', request, 'APPROVED', APPROVED_OFFER);

    Commitment__c commitment = [
      SELECT Approval_Request__c, Expires_On__c, Applied_Approval_Limit__c
      FROM Commitment__c
      WHERE Status__c = 'OFFERED'
    ];
    Assert.areEqual(request.Id, commitment.Approval_Request__c, 'H1');
    Assert.areEqual(Date.today().addDays(14), commitment.Expires_On__c, 'H1');
    Assert.areEqual(20, commitment.Applied_Approval_Limit__c, 'H1');
    request = [
      SELECT Decided_By__c, Decided_At__c
      FROM Approval_Request__c
      WHERE Id = :request.Id
    ];
    Assert.areEqual(approver.Id, request.Decided_By__c, 'H1');
    Assert.isNotNull(request.Decided_At__c, 'H1');
    Assert.areEqual(
      'APPROVAL_DECIDED',
      DealEvents.published[0].Event_Type__c,
      'H1'
    );
  }

  @IsTest
  static void changedQuoteInvalidatesTheRequest() {
    Approval_Request__c servicesAdded = pending(null, 'SALES_MANAGER');
    TestDeals.setLines(servicesAdded.Quote__c, 20000, MIXED);
    approve('H2', servicesAdded, 'INVALIDATED', ONLY_OLD_OFFER);
    String reason = [
      SELECT Status_Reason__c
      FROM Approval_Request__c
      WHERE Id = :servicesAdded.Id
    ]
    .Status_Reason__c;
    // The ledger holds no 5%, so the reason must not mention it.
    Assert.isFalse(reason.contains('5%'), 'H2: ' + reason);

    Approval_Request__c expired = pending(null, 'SALES_MANAGER');
    update new Quote(
      Id = expired.Quote__c,
      ExpirationDate = Date.today().addDays(-1)
    );
    approve('H3', expired, 'INVALIDATED', ONLY_OLD_OFFER);

    Approval_Request__c grown = pending(null, 'SALES_MANAGER');
    TestDeals.setLines(grown.Quote__c, 250000, SOFTWARE);
    approve('H4', grown, 'INVALIDATED', ONLY_OLD_OFFER);

    Approval_Request__c twoTerms = pending(1, 'SALES_MANAGER');
    TestDeals.setLines(twoTerms.Quote__c, 20000, MIXED);
    approve('H5', twoTerms, 'INVALIDATED', ONLY_OLD_OFFER);
  }

  @IsTest
  static void grownQuoteWithinTheApproversLevel() {
    Approval_Request__c request = pending(null, 'SALES_DIRECTOR');
    TestDeals.setLines(request.Quote__c, 60000, SOFTWARE);
    approve('H9', request, 'APPROVED', APPROVED_OFFER);
  }

  @IsTest
  static void approvalKeepsABetterOffer() {
    Approval_Request__c request = pending(null, 'SALES_MANAGER');
    TestDeals.insertCommitment(
      request.Quote__c,
      'DISCOUNT_PCT',
      19,
      'OFFERED',
      Date.today().addDays(7)
    );
    approve(
      'better offer',
      request,
      'APPROVED',
      'DISCOUNT_PCT 10 OFFERED, DISCOUNT_PCT 19 OFFERED'
    );
  }

  @IsTest
  static void approvalReplacesAnOfferFromAChangedDeal() {
    Approval_Request__c request = pending(null, 'SALES_MANAGER');
    Commitment__c stale = TestDeals.insertCommitment(
      request.Quote__c,
      'DISCOUNT_PCT',
      18,
      'OFFERED',
      Date.today().addDays(7)
    );
    update new Commitment__c(
      Id = stale.Id,
      Policy_Rule__c = 'Enterprise_Mid_Software'
    );
    approve(
      'stale offer',
      request,
      'APPROVED',
      'DISCOUNT_PCT 10 REVOKED, DISCOUNT_PCT 18 REVOKED, DISCOUNT_PCT 18 OFFERED'
    );
  }

  @IsTest
  static void rejectKeepsTheCurrentOffer() {
    Approval_Request__c request = pending(null, 'SALES_MANAGER');

    Assert.areEqual(
      'REJECTED',
      rejectAs(approver, request.Id).Status__c,
      'H6'
    );
    Assert.areEqual(
      ONLY_OLD_OFFER,
      TestDeals.commitments(request.Quote__c),
      'H6'
    );
  }

  @IsTest
  static void decidedRequestCannotBeDecidedAgain() {
    Approval_Request__c request = pending(null, 'SALES_MANAGER');
    approveAs(approver, request.Id);

    for (Boolean approve : new List<Boolean>{ true, false }) {
      try {
        if (approve) {
          approveAs(approver, request.Id);
        } else {
          rejectAs(approver, request.Id);
        }
        Assert.fail('H7: expected an error');
      } catch (ApprovalService.DecisionException error) {
        Assert.areEqual(
          '18% NEEDS_APPROVAL APPROVED SALES_MANAGER',
          TestDeals.requests(request.Quote__c),
          'H7'
        );
        Assert.areEqual(
          APPROVED_OFFER,
          TestDeals.commitments(request.Quote__c),
          'H7'
        );
      }
    }
  }

  @IsTest
  static void decidingNeedsThePermission() {
    Approval_Request__c request = pending(null, 'SALES_MANAGER');
    User outsider = insertUser('outsider');

    for (Boolean approve : new List<Boolean>{ true, false }) {
      try {
        if (approve) {
          approveAs(outsider, request.Id);
        } else {
          rejectAs(outsider, request.Id);
        }
        Assert.fail('H8: expected an error');
      } catch (ApprovalService.DecisionException error) {
        Assert.areEqual(
          '18% NEEDS_APPROVAL PENDING SALES_MANAGER',
          TestDeals.requests(request.Quote__c),
          'H8'
        );
        Assert.areEqual(
          ONLY_OLD_OFFER,
          TestDeals.commitments(request.Quote__c),
          'H8'
        );
      }
    }
  }

  // Both users see all records, so only the custom permission differs.
  private static User insertUser(String name) {
    User user = new User(
      LastName = name,
      Alias = name.left(8),
      Email = name + '@example.com',
      Username = name + '.' + UserInfo.getOrganizationId() + '@example.com',
      ProfileId = [
        SELECT Id
        FROM Profile
        WHERE Name = 'System Administrator'
      ]
      .Id,
      TimeZoneSidKey = UserInfo.getTimeZone().getID(),
      LocaleSidKey = 'en_US',
      LanguageLocaleKey = 'en_US',
      EmailEncodingKey = 'UTF-8'
    );
    System.runAs(new User(Id = UserInfo.getUserId())) {
      insert user;
    }
    return user;
  }

  private static Approval_Request__c approveAs(User user, Id requestId) {
    System.runAs(user) {
      return ApprovalService.approve(requestId);
    }
    return null;
  }

  private static Approval_Request__c rejectAs(User user, Id requestId) {
    System.runAs(user) {
      return ApprovalService.reject(requestId);
    }
    return null;
  }

  private static Approval_Request__c pending(Decimal freeMonths, String level) {
    Quote quote = TestDeals.insertQuote('Enterprise', 20000, SOFTWARE);
    TestDeals.insertCommitment(
      quote.Id,
      'DISCOUNT_PCT',
      10,
      'OFFERED',
      Date.today().addDays(7)
    );
    return TestDeals.insertPending(quote.Id, 18, freeMonths, level);
  }

  private static void approve(
    String row,
    Approval_Request__c request,
    String status,
    String commitments
  ) {
    Approval_Request__c decided = approveAs(approver, request.Id);
    Assert.areEqual(status, decided.Status__c, row);
    Assert.areEqual(
      status == 'INVALIDATED',
      decided.Status_Reason__c != null,
      row
    );
    Assert.areEqual(
      commitments,
      TestDeals.commitments(request.Quote__c),
      row
    );
  }
}
