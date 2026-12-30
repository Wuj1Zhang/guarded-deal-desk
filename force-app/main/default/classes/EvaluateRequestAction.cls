/** Agent action: ask for a discount, payment terms, or free months. */
public with sharing class EvaluateRequestAction {
  public class Input {
    @InvocableVariable(required=true)
    public String accountId;
    @InvocableVariable(required=true)
    public String quoteId;
    @InvocableVariable
    public String runId;
    @InvocableVariable(description='Total discount percent the buyer asks for')
    public Decimal discountPercent;
    @InvocableVariable(description='Payment terms the buyer asks for, in days')
    public Decimal paymentDays;
    @InvocableVariable(description='Free months the buyer asks for')
    public Decimal freeMonths;
  }

  public class Output {
    @InvocableVariable(description='Overall decision')
    public String decision;
    @InvocableVariable(description='What the agent may tell the buyer')
    public String message;
    @InvocableVariable(description='A person has to take over')
    public Boolean needsHuman = false;
  }

  @InvocableMethod(
    label='Evaluate Deal Request'
    description='Decides a requested discount, payment terms, or free months, and sends it for approval if policy requires that.'
  )
  public static List<Output> run(List<Input> inputs) {
    Input input = (Input) ActionInput.single(inputs);
    PolicyEngine.Request request = new PolicyEngine.Request();
    request.discountPercent = input.discountPercent;
    request.paymentDays = input.paymentDays;
    request.freeMonths = input.freeMonths;

    Output output = new Output();
    try {
      PolicyEngine.Result result = DealDesk.evaluate(
        ActionInput.toId(input.accountId),
        ActionInput.toId(input.quoteId),
        request,
        input.runId
      );
      output.decision = result.decision;
      output.message = result.reason;
      output.needsHuman = result.needsHuman;
    } catch (PolicyEngine.InvalidRequestException error) {
      output.decision = 'INVALID_REQUEST';
      output.message = error.getMessage();
    }
    return new List<Output>{ output };
  }
}
