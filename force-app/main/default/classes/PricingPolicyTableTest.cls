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
        Max_Free_Months__c
      FROM Pricing_Policy__mdt
      ORDER BY Min_Deal_Amount__c
    ];
  }
}
