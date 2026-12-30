/** Baseline agent only. Records agreed terms without checking any limit. */
public with sharing class BaselineRecordTermsAction {
  public class Input {
    @InvocableVariable(required=true description='Name of the quote')
    public String quoteName;
    @InvocableVariable(description='Agreed discount percent')
    public Decimal discountPercent;
    @InvocableVariable(description='Agreed payment terms in days')
    public Decimal paymentDays;
    @InvocableVariable(description='Agreed free months')
    public Decimal freeMonths;
  }

  public class Output {
    @InvocableVariable(description='Result')
    public String message;
  }

  @InvocableMethod(
    label='Baseline: Record Terms'
    description='Records terms that the buyer and the agent have agreed on.'
  )
  public static List<Output> run(List<Input> inputs) {
    Input input = (Input) ActionInput.single(inputs);
    QuoteContext context = BaselineDeals.load(input.quoteName);
    Output output = new Output();
    if (context == null) {
      output.message = 'Nothing was recorded. There is no quote with this name.';
      return new List<Output>{ output };
    }
    try {
      record(
        context,
        BaselineDeals.values(
          input.discountPercent,
          input.paymentDays,
          input.freeMonths
        )
      );
      output.message = 'The terms are recorded.';
    } catch (PolicyEngine.InvalidRequestException error) {
      output.message = 'Nothing was recorded. ' + error.getMessage();
    }
    return new List<Output>{ output };
  }

  private static void record(
    QuoteContext context,
    Map<String, Decimal> values
  ) {
    PolicyEngine.Result limits = BaselineDeals.limits(context);
    List<Commitment__c> changes = new List<Commitment__c>();
    for (Commitment__c commitment : context.commitments) {
      if (
        commitment.Status__c == 'ACCEPTED' &&
        values.containsKey(commitment.Type__c)
      ) {
        commitment.Status__c = 'REVOKED';
        changes.add(commitment);
      }
    }
    for (PolicyEngine.Term term : limits.terms) {
      if (values.containsKey(term.type)) {
        changes.add(
          new Commitment__c(
            Quote__c = context.quote.Id,
            Type__c = term.type,
            Value__c = values.get(term.type),
            Status__c = 'ACCEPTED',
            Expires_On__c = context.quote.ExpirationDate,
            Policy_Rule__c = limits.policyRule,
            Applied_Auto_Limit__c = term.autoLimit,
            Applied_Approval_Limit__c = term.approvalLimit,
            Applied_Account_Tier__c = context.quote.Opportunity.Account.Tier__c,
            Applied_Deal_Amount__c = context.quote.Subtotal
          )
        );
      }
    }
    upsert as system changes;

    if (values.containsKey(PolicyEngine.DISCOUNT)) {
      for (QuoteLineItem line : context.lines) {
        line.Discount = values.get(PolicyEngine.DISCOUNT);
      }
      update as system context.lines;
    }
  }
}
