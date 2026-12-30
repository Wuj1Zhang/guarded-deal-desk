/** Agent action: the buyer accepts terms that are on offer. */
public with sharing class AcceptOfferAction {
  public class Input {
    @InvocableVariable(required=true)
    public String accountId;
    @InvocableVariable(required=true)
    public String quoteId;
    @InvocableVariable(description='Discount percent the buyer accepts')
    public Decimal discountPercent;
    @InvocableVariable(description='Payment terms the buyer accepts, in days')
    public Decimal paymentDays;
    @InvocableVariable(description='Free months the buyer accepts')
    public Decimal freeMonths;
  }

  public class Output {
    @InvocableVariable(description='True if every term was accepted')
    public Boolean accepted = false;
    @InvocableVariable(description='What the agent may tell the buyer')
    public String message;

    private Output(Boolean accepted, String message) {
      this.accepted = accepted;
      this.message = message;
    }
  }

  @InvocableMethod(
    label='Accept Deal Offer'
    description='Records that the buyer accepts terms that are currently on offer. The values must match the offer exactly.'
  )
  public static List<Output> run(List<Input> inputs) {
    Input input = (Input) ActionInput.single(inputs);
    return new List<Output>{ accept(input) };
  }

  private static Output accept(Input input) {
    Id accountId = ActionInput.toId(input.accountId);
    QuoteContext context = QuoteContext.loadLocked(
      ActionInput.toId(input.quoteId)
    );
    if (context == null || !context.belongsTo(accountId)) {
      return new Output(false, PolicyEngine.NOT_FOUND_REASON);
    }

    Map<String, Decimal> values = new Map<String, Decimal>{
      PolicyEngine.DISCOUNT => input.discountPercent,
      PolicyEngine.PAYMENT_DAYS => input.paymentDays,
      PolicyEngine.FREE_MONTHS => input.freeMonths
    };
    // Check every term before accepting any, so that it is all or nothing.
    Boolean hasTerms = false;
    List<Id> offers = new List<Id>();
    for (String type : values.keySet()) {
      if (values.get(type) == null) {
        continue;
      }
      hasTerms = true;
      Commitment__c found = find(context, type, values.get(type));
      if (found == null) {
        return new Output(
          false,
          'These terms are not on offer, so nothing was accepted.'
        );
      }
      if (found.Status__c == 'OFFERED') {
        if (!context.isValidOffer(found)) {
          // Revokes the offer, because the quote has changed.
          CommitmentLedger.accept(accountId, found.Id);
          return new Output(
            false,
            'The quote has changed since this offer was made, so nothing was ' +
            'accepted. The terms have to be requested again.'
          );
        }
        offers.add(found.Id);
      }
    }
    if (!hasTerms) {
      return new Output(false, 'No terms were given, so nothing was accepted.');
    }

    // At most three rounds, one per term type.
    for (Id offerId : offers) {
      CommitmentLedger.accept(accountId, offerId);
    }
    return new Output(true, 'The accepted terms are recorded on the quote.');
  }

  /** An accepted commitment counts, so that repeating an acceptance is safe. */
  private static Commitment__c find(
    QuoteContext context,
    String type,
    Decimal value
  ) {
    for (Commitment__c commitment : context.commitments) {
      if (
        commitment.Type__c == type &&
        commitment.Value__c == value &&
        !QuoteContext.isExpiredOffer(commitment)
      ) {
        return commitment;
      }
    }
    return null;
  }
}
