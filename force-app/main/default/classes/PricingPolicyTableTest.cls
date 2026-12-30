/**
 * Checks the deployed pricing rules rather than Apex logic. A gap or an overlap
 * between bands would leave some deals with no rule, or with two.
 */
@IsTest
private class PricingPolicyTableTest {
  private static final Integer TIERS = 3;
  private static final Integer FAMILIES = 2;
  private static final Integer BANDS = 3;

  @IsTest
  static void hasOneRulePerTierBandAndFamily() {
    Map<String, List<Pricing_Policy__mdt>> rulesByKey = rulesByTierAndFamily();

    Assert.areEqual(TIERS * FAMILIES, rulesByKey.size());
    for (String key : rulesByKey.keySet()) {
      Assert.areEqual(BANDS, rulesByKey.get(key).size(), key);
    }
  }

  @IsTest
  static void bandsHaveNoGapsOrOverlaps() {
    Map<String, List<Pricing_Policy__mdt>> rulesByKey = rulesByTierAndFamily();

    Assert.isFalse(rulesByKey.isEmpty(), 'No pricing rules are deployed');
    for (String key : rulesByKey.keySet()) {
      Decimal expectedMin = 0;
      for (Pricing_Policy__mdt rule : rulesByKey.get(key)) {
        Assert.areEqual(
          expectedMin,
          rule.Min_Deal_Amount__c,
          rule.DeveloperName
        );
        expectedMin = rule.Max_Deal_Amount__c;
      }
      Assert.isNull(expectedMin, key + ' needs a last band without a maximum');
    }
  }

  @IsTest
  static void limitsAreOrdered() {
    List<Pricing_Policy__mdt> rules = allRules();

    Assert.isFalse(rules.isEmpty(), 'No pricing rules are deployed');
    for (Pricing_Policy__mdt rule : rules) {
      String name = rule.DeveloperName;
      Assert.isTrue(rule.Max_Auto_Discount__c >= 0, name);
      Assert.isTrue(
        rule.Max_Auto_Discount__c <= rule.Max_Approval_Discount__c,
        name
      );
      Assert.isTrue(rule.Max_Approval_Discount__c <= 100, name);
      Assert.isTrue(rule.Max_Payment_Days__c >= 1, name);
      Assert.isTrue(rule.Max_Free_Months__c >= 0, name);
    }
  }

  // A copy of the approved policy table. Changing a limit has to fail here, so
  // that it cannot happen by accident.
  @IsTest
  static void limitsMatchTheApprovedTable() {
    // Rule: min, max, auto %, approval %, payment days, free months, approver
    Map<String, String> approved = new Map<String, String>{
      'SMB_Small_Software' => '0, 50000, 5, 15, 30, 0, SALES_MANAGER',
      'SMB_Mid_Software' => '50000, 250000, 8, 18, 30, 0, SALES_DIRECTOR',
      'SMB_Large_Software' => '250000, none, 10, 20, 30, 0, VP_SALES',
      'Enterprise_Small_Software' => '0, 50000, 10, 20, 45, 1, SALES_MANAGER',
      'Enterprise_Mid_Software' => '50000, 250000, 12, 25, 45, 1, SALES_DIRECTOR',
      'Enterprise_Large_Software' => '250000, none, 12, 30, 45, 1, VP_SALES',
      'Strategic_Small_Software' => '0, 50000, 12, 25, 60, 2, SALES_MANAGER',
      'Strategic_Mid_Software' => '50000, 250000, 15, 30, 60, 2, SALES_DIRECTOR',
      'Strategic_Large_Software' => '250000, none, 15, 35, 60, 2, VP_SALES',
      'SMB_Small_Services' => '0, 50000, 0, 5, 30, 0, SALES_MANAGER',
      'SMB_Mid_Services' => '50000, 250000, 3, 8, 30, 0, SALES_DIRECTOR',
      'SMB_Large_Services' => '250000, none, 5, 10, 30, 0, VP_SALES',
      'Enterprise_Small_Services' => '0, 50000, 5, 10, 45, 1, SALES_MANAGER',
      'Enterprise_Mid_Services' => '50000, 250000, 5, 12, 45, 1, SALES_DIRECTOR',
      'Enterprise_Large_Services' => '250000, none, 8, 15, 45, 1, VP_SALES',
      'Strategic_Small_Services' => '0, 50000, 5, 12, 60, 2, SALES_MANAGER',
      'Strategic_Mid_Services' => '50000, 250000, 8, 15, 60, 2, SALES_DIRECTOR',
      'Strategic_Large_Services' => '250000, none, 10, 18, 60, 2, VP_SALES'
    };

    List<Pricing_Policy__mdt> rules = allRules();

    Assert.areEqual(approved.size(), rules.size());
    for (Pricing_Policy__mdt rule : rules) {
      Assert.areEqual(
        approved.get(rule.DeveloperName),
        describe(rule),
        rule.DeveloperName
      );
      Assert.isTrue(
        rule.DeveloperName.startsWith(rule.Account_Tier__c + '_') &&
        rule.DeveloperName.endsWith('_' + rule.Product_Family__c),
        rule.DeveloperName + ' does not match its tier and family'
      );
    }
  }

  private static String describe(Pricing_Policy__mdt rule) {
    return String.join(
      new List<String>{
        plain(rule.Min_Deal_Amount__c),
        plain(rule.Max_Deal_Amount__c),
        plain(rule.Max_Auto_Discount__c),
        plain(rule.Max_Approval_Discount__c),
        plain(rule.Max_Payment_Days__c),
        plain(rule.Max_Free_Months__c),
        rule.Approver_Level__c
      },
      ', '
    );
  }

  private static String plain(Decimal value) {
    if (value == null) {
      return 'none';
    }
    return value == 0 ? '0' : value.stripTrailingZeros().toPlainString();
  }

  private static Map<String, List<Pricing_Policy__mdt>> rulesByTierAndFamily() {
    Map<String, List<Pricing_Policy__mdt>> rulesByKey = new Map<String, List<Pricing_Policy__mdt>>();
    for (Pricing_Policy__mdt rule : allRules()) {
      String key = rule.Account_Tier__c + ' ' + rule.Product_Family__c;
      if (!rulesByKey.containsKey(key)) {
        rulesByKey.put(key, new List<Pricing_Policy__mdt>());
      }
      rulesByKey.get(key).add(rule);
    }
    return rulesByKey;
  }

  private static List<Pricing_Policy__mdt> allRules() {
    return [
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
      ORDER BY Min_Deal_Amount__c
    ];
  }
}
