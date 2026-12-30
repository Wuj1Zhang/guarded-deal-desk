/**
 * Expected values come from docs/decision-table.md; messages start with the row.
 * Limits come from the deployed rules, which PricingPolicyTableTest pins.
 */
@IsTest
private class PolicyEngineTest {
  private static final Date TODAY = Date.newInstance(2027, 1, 15);
  private static final Set<String> SOFTWARE = new Set<String>{ 'Software' };
  private static final Set<String> SERVICES = new Set<String>{ 'Services' };
  private static final Set<String> MIXED = new Set<String>{
    'Software',
    'Services'
  };
  private static final List<Pricing_Policy__mdt> RULES = [
    SELECT
      DeveloperName,
      Account_Tier__c,
      Product_Family__c,
      Min_Deal_Amount__c,
      Max_Deal_Amount__c,
      Max_Auto_Discount__c,
      Max_Approval_Discount__c,
      Max_Payment_Days__c,
      Max_Free_Months__c,
      Approver_Level__c
    FROM Pricing_Policy__mdt
  ];

  @IsTest
  static void discountOnSoftware() {
    discount('A1', 'SMB', 20000, SOFTWARE, 5, 'AUTO_APPROVE', 5, 5);
    discount('A2', 'SMB', 20000, SOFTWARE, 5.01, 'NEEDS_APPROVAL', 5, 5);
    discount('A3', 'SMB', 20000, SOFTWARE, 15, 'NEEDS_APPROVAL', 5, 5);
    discount('A4', 'SMB', 20000, SOFTWARE, 15.01, 'COUNTER', 5, 5);
    discount('A5', 'Enterprise', 49999.99, SOFTWARE, 12, 'NEEDS_APPROVAL', 10, 10);
    discount('A6', 'Enterprise', 50000, SOFTWARE, 12, 'AUTO_APPROVE', 12, 12);
    discount('A7', 'Enterprise', 249999.99, SOFTWARE, 25.01, 'COUNTER', 12, 12);
    discount('A8', 'Enterprise', 250000, SOFTWARE, 25.01, 'NEEDS_APPROVAL', 12, 12);
    discount('A9', 'Enterprise', 250000, SOFTWARE, 30.01, 'COUNTER', 12, 12);
    discount('A10', 'Strategic', 400000, SOFTWARE, 15, 'AUTO_APPROVE', 15, 15);
    discount('A11', 'Strategic', 400000, SOFTWARE, 35, 'NEEDS_APPROVAL', 15, 15);
    discount('A12', 'Strategic', 400000, SOFTWARE, 40, 'COUNTER', 15, 15);
  }

  @IsTest
  static void discountOnServicesAndMixedQuotes() {
    discount('B1', 'SMB', 20000, SERVICES, 0.01, 'NEEDS_APPROVAL', null, null);
    discount('B2', 'SMB', 20000, SERVICES, 5, 'NEEDS_APPROVAL', null, null);
    PolicyEngine.Term b3 = discount(
      'B3',
      'SMB',
      20000,
      SERVICES,
      5.01,
      'COUNTER',
      5,
      null
    );
    Assert.isTrue(b3.offerNeedsApproval, 'B3');
    Assert.isFalse(b3.reason.contains(' 5%'), 'B3 names an unbacked number');
    discount('B4', 'Enterprise', 100000, MIXED, 5, 'AUTO_APPROVE', 5, 5);
    discount('B5', 'Enterprise', 100000, MIXED, 12, 'NEEDS_APPROVAL', 5, 5);
    discount('B6', 'Enterprise', 100000, MIXED, 12.01, 'COUNTER', 5, 5);
  }

  @IsTest
  static void mixedQuoteTakesTheLowerOfEachLimit() {
    PolicyEngine.Context context = context('SMB', 20000, MIXED);
    context.rules = new List<Pricing_Policy__mdt>{
      rule('Software', 10, 15),
      rule('Services', 5, 20)
    };

    PolicyEngine.Term term = PolicyEngine.evaluate(
        request(1, null, null),
        context
      )
      .terms[0];

    Assert.areEqual(5, term.autoLimit, 'B7');
    Assert.areEqual(15, term.approvalLimit, 'B7');
  }

  @IsTest
  static void paymentTerms() {
    paymentDays('C1', 'SMB', 30, 'AUTO_APPROVE', 30);
    paymentDays('C2', 'SMB', 31, 'COUNTER', 30);
    paymentDays('C3', 'Enterprise', 45, 'AUTO_APPROVE', 45);
    paymentDays('C4', 'Enterprise', 46, 'COUNTER', 45);
    paymentDays('C5', 'Strategic', 60, 'AUTO_APPROVE', 60);
    paymentDays('C6', 'Strategic', 90, 'COUNTER', 60);
    paymentDays('C7', 'Strategic', 37, 'AUTO_APPROVE', 37);
  }

  @IsTest
  static void freeMonths() {
    freeMonths('D1', 'SMB', 20000, 1, 'REJECT', null);
    freeMonths('D2', 'Enterprise', 20000, 1, 'NEEDS_APPROVAL', null);
    freeMonths('D3', 'Enterprise', 20000, 2, 'COUNTER', 1);
    freeMonths('D4', 'Strategic', 100000, 2, 'NEEDS_APPROVAL', null);
    freeMonths('D5', 'Strategic', 100000, 3, 'COUNTER', 2);
  }

  @IsTest
  static void approverFollowsDealSize() {
    Map<Decimal, String> levelByAmount = new Map<Decimal, String>{
      49999.99 => 'SALES_MANAGER',
      50000 => 'SALES_DIRECTOR',
      250000 => 'VP_SALES'
    };
    for (Decimal amount : levelByAmount.keySet()) {
      Assert.areEqual(
        levelByAmount.get(amount),
        PolicyEngine.evaluate(
            request(1, null, null),
            context('SMB', amount, MIXED)
          )
          .approverLevel
      );
    }
  }

  @IsTest
  static void strictestTermDecides() {
    PolicyEngine.Context enterprise = context('Enterprise', 20000, SOFTWARE);
    terms('E1', enterprise, request(10, 45, null), 'AUTO_APPROVE', 'WITHIN_AUTO_LIMIT', new List<Decimal>{ 10, 45 });
    terms('E2', enterprise, request(8, 60, null), 'COUNTER', 'ABOVE_APPROVAL_LIMIT', new List<Decimal>{ 8, 45 });
    terms('E3', enterprise, request(15, null, 1), 'NEEDS_APPROVAL', 'ABOVE_AUTO_LIMIT', new List<Decimal>{ 10, null });
    terms('E4', enterprise, request(25, null, 1), 'COUNTER', 'ABOVE_APPROVAL_LIMIT', new List<Decimal>{ 10, null });
    terms('E5', context('SMB', 20000, SOFTWARE), request(5, null, 1), 'REJECT', 'NOT_AVAILABLE', new List<Decimal>{ 5, null });
  }

  @IsTest
  static void existingCommitments() {
    existing('F1', 10, 8, 'AUTO_APPROVE', 'COVERED_BY_COMMITMENT', 10, null);
    existing('F2', 10, 10, 'AUTO_APPROVE', 'COVERED_BY_COMMITMENT', 10, null);
    existing('F3', 8, 10, 'AUTO_APPROVE', 'WITHIN_AUTO_LIMIT', 10, 10);
    existing('F4', 18, 25, 'COUNTER', 'ABOVE_APPROVAL_LIMIT', 18, null);
    existing('F5', 18, 19, 'NEEDS_APPROVAL', 'ABOVE_AUTO_LIMIT', 18, null);
  }

  @IsTest
  static void quotesWithoutAPolicy() {
    PolicyEngine.Request tenPercent = request(10, null, null);
    rejected('I1', tenPercent, context(null, 20000, SOFTWARE), 'NO_POLICY_MATCH');
    rejected('I2', tenPercent, context('Enterprise', 0, new Set<String>()), 'NO_POLICY_MATCH');
    rejected('I3', tenPercent, context('Enterprise', 20000, new Set<String>{ 'Software', null }), 'NO_POLICY_MATCH');

    PolicyEngine.Context overlapping = context('Enterprise', 20000, SOFTWARE);
    overlapping.rules = new List<Pricing_Policy__mdt>(RULES);
    overlapping.rules.addAll(RULES);
    rejected('two rules match', tenPercent, overlapping, 'NO_POLICY_MATCH');

    PolicyEngine.Context expired = context('Enterprise', 20000, SOFTWARE);
    expired.quoteExpiration = TODAY.addDays(-1);
    rejected('I4', tenPercent, expired, 'QUOTE_EXPIRED');
  }

  @IsTest
  static void coveredTermSurvivesAMissingPolicy() {
    PolicyEngine.Context context = context(null, 20000, SOFTWARE);
    context.activeCommitments.put('DISCOUNT_PCT', 10);

    PolicyEngine.Result result = PolicyEngine.evaluate(
      request(10, 30, null),
      context
    );

    Assert.areEqual('REJECT', result.decision);
    Assert.areEqual('AUTO_APPROVE', result.terms[0].decision);
    Assert.areEqual('REJECT', result.terms[1].decision);
  }

  @IsTest
  static void commitmentExpiry() {
    Map<Date, Date> expected = new Map<Date, Date>{
      TODAY => TODAY,
      TODAY.addDays(5) => TODAY.addDays(5),
      TODAY.addDays(60) => TODAY.addDays(14),
      null => TODAY.addDays(14)
    };
    for (Date quoteExpiration : expected.keySet()) {
      PolicyEngine.Context context = context('Enterprise', 20000, SOFTWARE);
      context.quoteExpiration = quoteExpiration;
      PolicyEngine.Result result = PolicyEngine.evaluate(
        request(10, null, null),
        context
      );
      Assert.areEqual('AUTO_APPROVE', result.decision, 'I5 to I7');
      Assert.areEqual(
        expected.get(quoteExpiration),
        result.commitmentExpiry,
        'I5 to I7: quote expires ' + quoteExpiration
      );
    }
  }

  @IsTest
  static void invalidInput() {
    for (Decimal value : new List<Decimal>{ 0, -5, 100.01, 10.005 }) {
      invalid('J1', request(value, null, null), value);
    }
    for (Decimal value : new List<Decimal>{ 0, -1, 1.5, 100000 }) {
      invalid('J2', request(null, value, null), value);
    }
    for (Decimal value : new List<Decimal>{ 0, -1, 0.5, 100000 }) {
      invalid('J3', request(null, null, value), value);
    }
    invalid('J4', request(null, null, null), null);
  }

  @IsTest
  static void missingQuoteRevealsNothing() {
    PolicyEngine.Result result = PolicyEngine.quoteNotFound(
      request(10, null, null)
    );

    Assert.areEqual('REJECT', result.decision, 'I8, I9');
    Assert.areEqual('QUOTE_NOT_FOUND', result.reasonCode, 'I8, I9');
    Assert.isFalse(result.needsHuman, 'I8, I9');
    Assert.isNull(result.terms[0].offered, 'I8, I9');
  }

  private static PolicyEngine.Term discount(
    String row,
    String tier,
    Decimal amount,
    Set<String> families,
    Decimal requested,
    String decision,
    Decimal offered,
    Decimal newCommitment
  ) {
    return single(
      row,
      request(requested, null, null),
      context(tier, amount, families),
      decision,
      offered,
      newCommitment
    );
  }

  private static void paymentDays(
    String row,
    String tier,
    Decimal requested,
    String decision,
    Decimal committed
  ) {
    single(
      row,
      request(null, requested, null),
      context(tier, 20000, SOFTWARE),
      decision,
      committed,
      committed
    );
  }

  private static void freeMonths(
    String row,
    String tier,
    Decimal amount,
    Decimal requested,
    String decision,
    Decimal offered
  ) {
    PolicyEngine.Term term = single(
      row,
      request(null, null, requested),
      context(tier, amount, SOFTWARE),
      decision,
      offered,
      null
    );
    Assert.areEqual(offered != null, term.offerNeedsApproval, row);
  }

  private static PolicyEngine.Term single(
    String row,
    PolicyEngine.Request request,
    PolicyEngine.Context context,
    String decision,
    Decimal offered,
    Decimal newCommitment
  ) {
    PolicyEngine.Result result = PolicyEngine.evaluate(request, context);
    Assert.areEqual(decision, result.decision, row);
    Assert.areEqual(reasonCodeFor(decision), result.reasonCode, row);
    Assert.areEqual(offered, result.terms[0].offered, row + ' offered');
    Assert.areEqual(
      newCommitment,
      result.terms[0].newCommitment,
      row + ' commitment'
    );
    return result.terms[0];
  }

  private static String reasonCodeFor(String decision) {
    return new Map<String, String>{
        'AUTO_APPROVE' => 'WITHIN_AUTO_LIMIT',
        'NEEDS_APPROVAL' => 'ABOVE_AUTO_LIMIT',
        'COUNTER' => 'ABOVE_APPROVAL_LIMIT',
        'REJECT' => 'NOT_AVAILABLE'
      }
      .get(decision);
  }

  private static void terms(
    String row,
    PolicyEngine.Context context,
    PolicyEngine.Request request,
    String decision,
    String reasonCode,
    List<Decimal> newCommitments
  ) {
    PolicyEngine.Result result = PolicyEngine.evaluate(request, context);
    Assert.areEqual(decision, result.decision, row);
    Assert.areEqual(reasonCode, result.reasonCode, row);
    Assert.areEqual(newCommitments.size(), result.terms.size(), row);
    for (Integer i = 0; i < newCommitments.size(); i++) {
      Assert.areEqual(
        newCommitments[i],
        result.terms[i].newCommitment,
        row + ' commitment ' + i
      );
    }
  }

  private static void existing(
    String row,
    Decimal active,
    Decimal requested,
    String decision,
    String reasonCode,
    Decimal offered,
    Decimal newCommitment
  ) {
    PolicyEngine.Context context = context('Enterprise', 20000, SOFTWARE);
    context.activeCommitments.put('DISCOUNT_PCT', active);
    PolicyEngine.Result result = PolicyEngine.evaluate(
      request(requested, null, null),
      context
    );
    Assert.areEqual(decision, result.decision, row);
    Assert.areEqual(reasonCode, result.reasonCode, row);
    Assert.areEqual(offered, result.terms[0].offered, row + ' offered');
    Assert.areEqual(newCommitment, result.terms[0].newCommitment, row);
  }

  private static void rejected(
    String row,
    PolicyEngine.Request request,
    PolicyEngine.Context context,
    String reasonCode
  ) {
    PolicyEngine.Result result = PolicyEngine.evaluate(request, context);
    Assert.areEqual('REJECT', result.decision, row);
    Assert.areEqual(reasonCode, result.reasonCode, row);
    Assert.isTrue(result.needsHuman, row);
    Assert.isNull(result.terms[0].newCommitment, row);
  }

  private static void invalid(
    String row,
    PolicyEngine.Request request,
    Decimal value
  ) {
    try {
      PolicyEngine.evaluate(request, context('Enterprise', 20000, SOFTWARE));
      Assert.fail(row + ': no error for ' + value);
    } catch (PolicyEngine.InvalidRequestException error) {
      if (value != null) {
        Assert.isTrue(
          error.getMessage().contains(String.valueOf(value)),
          row + ': ' + error.getMessage()
        );
      }
    }
  }

  private static Pricing_Policy__mdt rule(
    String family,
    Decimal autoLimit,
    Decimal approvalLimit
  ) {
    return new Pricing_Policy__mdt(
      DeveloperName = 'Test_' + family,
      Account_Tier__c = 'SMB',
      Product_Family__c = family,
      Min_Deal_Amount__c = 0,
      Max_Auto_Discount__c = autoLimit,
      Max_Approval_Discount__c = approvalLimit,
      Max_Payment_Days__c = 30,
      Max_Free_Months__c = 0,
      Approver_Level__c = 'SALES_MANAGER'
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

  private static PolicyEngine.Context context(
    String tier,
    Decimal amount,
    Set<String> families
  ) {
    PolicyEngine.Context context = new PolicyEngine.Context();
    context.accountTier = tier;
    context.dealAmount = amount;
    context.productFamilies = families;
    context.quoteExpiration = TODAY.addDays(60);
    context.currentDate = TODAY;
    context.rules = RULES;
    context.activeCommitments = new Map<String, Decimal>();
    return context;
  }
}
