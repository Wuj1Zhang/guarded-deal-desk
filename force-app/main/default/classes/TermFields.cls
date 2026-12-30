/** Approval requests and decision logs use the same two fields for each term. */
public with sharing class TermFields {
  public static final Map<String, String> VALUE = new Map<String, String>{
    PolicyEngine.DISCOUNT => 'Requested_Discount__c',
    PolicyEngine.PAYMENT_DAYS => 'Requested_Payment_Days__c',
    PolicyEngine.FREE_MONTHS => 'Requested_Free_Months__c'
  };
  public static final Map<String, String> DECISION = new Map<String, String>{
    PolicyEngine.DISCOUNT => 'Discount_Decision__c',
    PolicyEngine.PAYMENT_DAYS => 'Payment_Decision__c',
    PolicyEngine.FREE_MONTHS => 'Free_Months_Decision__c'
  };

  public static void write(SObject record, List<PolicyEngine.Term> terms) {
    for (PolicyEngine.Term term : terms) {
      record.put(VALUE.get(term.type), term.requested);
      record.put(DECISION.get(term.type), term.decision);
    }
  }
}
