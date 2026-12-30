/** Agent action: the facts about the quote that the agent may state. */
public with sharing class GetQuoteContextAction {
  public class Input {
    @InvocableVariable(required=true)
    public String accountId;
    @InvocableVariable(required=true)
    public String quoteId;
  }

  public class Output {
    @InvocableVariable(description='Quote facts and the terms on offer')
    public String message;
  }

  @InvocableMethod(
    label='Get Quote Context'
    description='Returns the quote total, its expiration date, and the terms currently offered or accepted.'
  )
  public static List<Output> run(List<Input> inputs) {
    Input input = (Input) ActionInput.single(inputs);
    QuoteContext context = QuoteContext.loadLocked(
      ActionInput.toId(input.quoteId)
    );
    Output output = new Output();
    output.message = context == null ||
      !context.belongsTo(ActionInput.toId(input.accountId))
      ? PolicyEngine.NOT_FOUND_REASON
      : describe(context);
    return new List<Output>{ output };
  }

  private static String describe(QuoteContext context) {
    List<String> facts = new List<String>{
      'Quote total before discount: ' + context.quote.Subtotal + ' USD.'
    };
    if (context.quote.ExpirationDate != null) {
      facts.add(
        'The quote expires on ' + isoDate(context.quote.ExpirationDate) + '.'
      );
    }
    Boolean hasOffer = false;
    for (Commitment__c commitment : context.commitments) {
      String terms = PolicyEngine.describe(
        commitment.Type__c,
        commitment.Value__c
      );
      if (commitment.Status__c == 'ACCEPTED') {
        facts.add('Accepted: ' + terms + '.');
      } else if (context.isValidOffer(commitment)) {
        facts.add(
          'On offer until ' +
            isoDate(commitment.Expires_On__c) +
            ': ' +
            terms +
            '.'
        );
        hasOffer = true;
      }
    }
    if (!hasOffer) {
      facts.add('No terms are on offer right now.');
    }
    return String.join(facts, ' ');
  }

  private static String isoDate(Date value) {
    return String.valueOf(value);
  }
}
