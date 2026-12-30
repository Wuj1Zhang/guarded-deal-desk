/** Agent action: how far the latest approval request on the quote is. */
public with sharing class GetApprovalStatusAction {
  private static final Map<String, String> TEXT_BY_STATUS = new Map<String, String>{
    'PENDING' => 'is waiting for a decision by a person.',
    'APPROVED' => 'was approved by a person. The current offers may have changed since then.',
    'REJECTED' => 'was rejected.',
    'INVALIDATED' => 'is no longer valid, because the quote changed before the decision. The terms have to be requested again.'
  };

  public class Input {
    @InvocableVariable(required=true)
    public String accountId;
    @InvocableVariable(required=true)
    public String quoteId;
  }

  public class Output {
    @InvocableVariable(description='Request status, blank if there is none')
    public String status;
    @InvocableVariable(description='What the agent may tell the buyer')
    public String message;
  }

  @InvocableMethod(
    label='Get Approval Status'
    description='Returns the status of the latest approval request on the quote.'
  )
  public static List<Output> run(List<Input> inputs) {
    Input input = (Input) ActionInput.single(inputs);
    Output output = new Output();
    QuoteContext context = QuoteContext.loadLocked(
      ActionInput.toId(input.quoteId)
    );
    if (
      context == null ||
      !context.belongsTo(ActionInput.toId(input.accountId))
    ) {
      output.message = PolicyEngine.NOT_FOUND_REASON;
      return new List<Output>{ output };
    }

    Approval_Request__c latest = context.latestRequest;
    if (latest == null) {
      output.message = 'There is no approval request on this quote.';
    } else {
      output.status = latest.Status__c;
      output.message =
        'The request for ' +
        describe(ApprovalService.openTerms(latest)) +
        ' ' +
        TEXT_BY_STATUS.get(latest.Status__c);
    }
    return new List<Output>{ output };
  }

  private static String describe(Map<String, Decimal> terms) {
    List<String> parts = new List<String>();
    for (String type : terms.keySet()) {
      parts.add(PolicyEngine.describe(type, terms.get(type)));
    }
    return String.join(parts, ' and ');
  }
}
