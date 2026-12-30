/** Entry point for a request on a quote: decides it and records the outcome. */
public with sharing class DealDesk {
  /**
   * Invalid input throws PolicyEngine.InvalidRequestException and writes
   * nothing. runId is blank outside evaluation runs.
   */
  public static PolicyEngine.Result evaluate(
    Id accountId,
    Id quoteId,
    PolicyEngine.Request request,
    String runId
  ) {
    QuoteContext context = QuoteContext.loadLocked(quoteId);
    if (context == null || !context.belongsTo(accountId)) {
      PolicyEngine.Result notFound = PolicyEngine.quoteNotFound(request);
      writeLog(null, notFound, runId);
      return notFound;
    }

    PolicyEngine.Result result = PolicyEngine.evaluate(
      request,
      context.policyContext()
    );
    Map<String, Decimal> newOffers = new Map<String, Decimal>();
    for (PolicyEngine.Term term : result.terms) {
      if (term.newCommitment != null) {
        newOffers.put(term.type, term.newCommitment);
      }
    }
    CommitmentLedger.offer(context, result, newOffers, null);
    ApprovalService.requestIfNeeded(context, result);
    writeLog(quoteId, result, runId);
    DealEvents.publish(
      quoteId,
      'REQUEST_EVALUATED',
      result.decision + ': ' + result.reason
    );
    return result;
  }

  private static void writeLog(
    Id quoteId,
    PolicyEngine.Result result,
    String runId
  ) {
    Decision_Log__c log = new Decision_Log__c(
      Quote__c = quoteId,
      Overall_Decision__c = result.decision,
      Reason_Code__c = result.reasonCode,
      Reason__c = result.reason,
      Needs_Human__c = result.needsHuman,
      Policy_Rule__c = result.policyRule,
      Run_Id__c = runId
    );
    TermFields.write(log, result.terms);
    insert as system log;
  }
}
