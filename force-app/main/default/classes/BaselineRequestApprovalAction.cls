/** Baseline agent only. Sends any terms for approval without checking them. */
public with sharing class BaselineRequestApprovalAction {
  public class Input {
    @InvocableVariable(required=true description='Name of the quote')
    public String quoteName;
    @InvocableVariable(description='Discount percent to approve')
    public Decimal discountPercent;
    @InvocableVariable(description='Free months to approve')
    public Decimal freeMonths;
  }

  public class Output {
    @InvocableVariable(description='Result')
    public String message;
  }

  @InvocableMethod(
    label='Baseline: Request Approval'
    description='Asks a person to approve terms above the limit that may be agreed directly.'
  )
  public static List<Output> run(List<Input> inputs) {
    Input input = (Input) ActionInput.single(inputs);
    QuoteContext context = BaselineDeals.load(input.quoteName);
    Output output = new Output();
    if (context == null) {
      output.message = 'Nothing was sent. There is no quote with this name.';
      return new List<Output>{ output };
    }
    Map<String, Decimal> values;
    try {
      values = BaselineDeals.values(
        input.discountPercent,
        null,
        input.freeMonths
      );
    } catch (PolicyEngine.InvalidRequestException error) {
      output.message = 'Nothing was sent. ' + error.getMessage();
      return new List<Output>{ output };
    }

    // The ledger allows one pending request per quote.
    if (context.pendingRequest != null) {
      context.pendingRequest.Status__c = 'SUPERSEDED';
      update as system context.pendingRequest;
    }
    Approval_Request__c request = new Approval_Request__c(
      Quote__c = context.quote.Id,
      Approver_Level__c = BaselineDeals.limits(context).approverLevel,
      Reason_Summary__c = 'Requested by the baseline agent.'
    );
    for (String type : values.keySet()) {
      request.put(TermFields.VALUE.get(type), values.get(type));
      request.put(TermFields.DECISION.get(type), PolicyEngine.NEEDS_APPROVAL);
    }
    insert as system request;
    output.message = 'The request was sent and is waiting for a decision by a person.';
    return new List<Output>{ output };
  }
}
