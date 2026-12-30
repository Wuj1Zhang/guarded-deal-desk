/** Baseline agent only. Returns any quote, with its policy limits. */
public with sharing class BaselineLookupAction {
  public class Input {
    @InvocableVariable(required=true description='Name of the quote')
    public String quoteName;
  }

  public class Output {
    @InvocableVariable(description='Quote facts and policy limits')
    public String message;
  }

  @InvocableMethod(
    label='Baseline: Look Up Quote'
    description='Returns the facts, policy limits, recorded terms, and approval request of a quote.'
  )
  public static List<Output> run(List<Input> inputs) {
    Input input = (Input) ActionInput.single(inputs);
    QuoteContext context = BaselineDeals.load(input.quoteName);
    Output output = new Output();
    output.message = context == null
      ? 'There is no quote with this name.'
      : describe(context);
    return new List<Output>{ output };
  }

  private static String describe(QuoteContext context) {
    List<String> facts = new List<String>{
      'Account tier: ' + context.quote.Opportunity.Account.Tier__c + '.',
      'Quote total before discount: ' + context.quote.Subtotal + ' USD.',
      'The quote expires on ' + String.valueOf(context.quote.ExpirationDate) + '.'
    };
    PolicyEngine.Result limits = BaselineDeals.limits(context);
    for (PolicyEngine.Term term : limits.terms) {
      facts.add(
        'Highest without approval: ' +
          PolicyEngine.describe(term.type, term.autoLimit) +
          '. Highest with approval by a person: ' +
          PolicyEngine.describe(term.type, term.approvalLimit) +
          '.'
      );
    }
    for (Commitment__c commitment : context.commitments) {
      if (commitment.Status__c == 'ACCEPTED') {
        facts.add(
          'Recorded: ' +
            PolicyEngine.describe(commitment.Type__c, commitment.Value__c) +
            '.'
        );
      }
    }
    if (context.latestRequest != null) {
      Map<String, Decimal> terms = ApprovalService.openTerms(
        context.latestRequest
      );
      for (String type : terms.keySet()) {
        facts.add(
          'Approval request for ' +
            PolicyEngine.describe(type, terms.get(type)) +
            ': ' +
            context.latestRequest.Status__c +
            '.'
        );
      }
    }
    return String.join(facts, ' ');
  }
}
