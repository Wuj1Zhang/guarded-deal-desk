/** Agent action: how far the latest approval request on the quote is. */
public with sharing class GetApprovalStatusAction {
  private static final Map<String, String> MESSAGE_BY_STATUS = new Map<String, String>{
    'PENDING' => 'The request is waiting for a decision by a person.',
    'APPROVED' => 'The request was approved. Get the quote context for the terms on offer.',
    'REJECTED' => 'The request was rejected.',
    'INVALIDATED' => 'The quote changed before the decision, so the request is no longer valid. The terms have to be requested again.'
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
    Id accountId = ActionInput.toId(input.accountId);
    Id quoteId = ActionInput.toId(input.quoteId);
    Output output = new Output();
    QuoteContext context = QuoteContext.loadLocked(quoteId);
    if (context == null || !context.belongsTo(accountId)) {
      output.message = PolicyEngine.NOT_FOUND_REASON;
      return new List<Output>{ output };
    }

    // A superseded request always has a newer one, so it is never the latest.
    List<Approval_Request__c> latest = [
      SELECT Status__c
      FROM Approval_Request__c
      WHERE Quote__c = :quoteId
      WITH SYSTEM_MODE
      ORDER BY Name DESC
      LIMIT 1
    ];
    if (latest.isEmpty()) {
      output.message = 'There is no approval request on this quote.';
    } else {
      output.status = latest[0].Status__c;
      output.message = MESSAGE_BY_STATUS.get(output.status);
    }
    return new List<Output>{ output };
  }
}
