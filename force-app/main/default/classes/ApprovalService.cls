/** Opens approval requests and applies a person's decision on them. */
public with sharing class ApprovalService {
  private static final List<String> LEVELS = new List<String>{
    'SALES_MANAGER',
    'SALES_DIRECTOR',
    'VP_SALES'
  };

  public class DecisionException extends Exception {
  }

  /**
   * Opens a request if any term needs approval. A quote has at most one
   * pending request, so open terms of an older one move to the new one.
   */
  public static void requestIfNeeded(
    QuoteContext context,
    PolicyEngine.Result result
  ) {
    Approval_Request__c request = new Approval_Request__c(
      Quote__c = context.quote.Id,
      Approver_Level__c = result.approverLevel,
      Reason_Summary__c = result.reason
    );
    TermFields.write(request, result.terms);
    if (openTerms(request).isEmpty()) {
      return;
    }

    Approval_Request__c pending = context.pendingRequest;
    if (pending != null) {
      Map<String, Decimal> pendingTerms = openTerms(pending);
      for (String type : pendingTerms.keySet()) {
        if (!openTerms(request).containsKey(type)) {
          request.put(TermFields.VALUE.get(type), pendingTerms.get(type));
          request.put(
            TermFields.DECISION.get(type),
            PolicyEngine.NEEDS_APPROVAL
          );
          request.Reason_Summary__c +=
            ' Still open from the earlier request: ' +
            PolicyEngine.describe(type, pendingTerms.get(type)) +
            '.';
        }
      }
      if (
        openTerms(request) == pendingTerms &&
        request.Approver_Level__c == pending.Approver_Level__c
      ) {
        return;
      }
      pending.Status__c = 'SUPERSEDED';
      pending.Status_Reason__c = 'Replaced by a newer request.';
      update as system pending;
    }
    insert as system request;
    DealEvents.publish(
      context.quote.Id,
      'APPROVAL_REQUESTED',
      request.Approver_Level__c + ': ' + request.Reason_Summary__c
    );
  }

  /**
   * Checks the request against the current quote first. If policy no longer
   * allows it, the request becomes INVALIDATED and nothing is committed.
   */
  public static Approval_Request__c approve(Id requestId) {
    QuoteContext context = contextOf(requestId);
    Approval_Request__c pending = context.pendingRequest;

    Map<String, Decimal> terms = openTerms(pending);
    PolicyEngine.Request request = new PolicyEngine.Request();
    request.discountPercent = terms.get(PolicyEngine.DISCOUNT);
    request.paymentDays = terms.get(PolicyEngine.PAYMENT_DAYS);
    request.freeMonths = terms.get(PolicyEngine.FREE_MONTHS);

    PolicyEngine.Context policyContext = context.policyContext();
    Map<String, Decimal> active = policyContext.activeCommitments;
    // Without this, a covered term would skip the check of current limits.
    policyContext.activeCommitments = new Map<String, Decimal>();
    PolicyEngine.Result result = PolicyEngine.evaluate(request, policyContext);

    pending.Status_Reason__c = whyInvalid(result, pending.Approver_Level__c);
    pending.Status__c = pending.Status_Reason__c == null
      ? 'APPROVED'
      : 'INVALIDATED';
    Map<String, Decimal> newOffers = new Map<String, Decimal>();
    if (pending.Status__c == 'APPROVED') {
      for (String type : terms.keySet()) {
        // Never replace a better offer that is still valid.
        if (active.get(type) == null || active.get(type) < terms.get(type)) {
          newOffers.put(type, terms.get(type));
        }
      }
    }
    CommitmentLedger.offer(context, result, newOffers, pending.Id);
    return saveDecision(context);
  }

  public static Approval_Request__c reject(Id requestId) {
    QuoteContext context = contextOf(requestId);
    context.pendingRequest.Status__c = 'REJECTED';
    return saveDecision(context);
  }

  private static QuoteContext contextOf(Id requestId) {
    if (!FeatureManagement.checkPermission('Approve_Deal_Requests')) {
      throw new DecisionException(
        'You do not have permission to decide approval requests.'
      );
    }
    List<Approval_Request__c> found = [
      SELECT Quote__c
      FROM Approval_Request__c
      WHERE Id = :requestId
      WITH SYSTEM_MODE
    ];
    QuoteContext context = found.isEmpty()
      ? null
      : QuoteContext.loadLocked(found[0].Quote__c);
    if (context?.pendingRequest?.Id != requestId || requestId == null) {
      throw new DecisionException('This request is not pending.');
    }
    return context;
  }

  private static String whyInvalid(PolicyEngine.Result result, String level) {
    for (PolicyEngine.Term term : result.terms) {
      if (term.decision == PolicyEngine.REJECT) {
        return term.reason;
      }
      // The counter text names an offer, but none is made here.
      if (term.decision == PolicyEngine.COUNTER) {
        return 'Policy no longer allows the requested terms on this quote.';
      }
    }
    return LEVELS.indexOf(result.approverLevel) > LEVELS.indexOf(level)
      ? 'The quote now needs approval by ' + result.approverLevel + '.'
      : null;
  }

  private static Approval_Request__c saveDecision(QuoteContext context) {
    Approval_Request__c request = context.pendingRequest;
    request.Decided_By__c = UserInfo.getUserId();
    request.Decided_At__c = System.now();
    update as system request;
    DealEvents.publish(
      context.quote.Id,
      'APPROVAL_DECIDED',
      request.Status__c +
        (request.Status_Reason__c == null ? '' : ': ' + request.Status_Reason__c)
    );
    return request;
  }

  /**
   * The terms a person decides on, without those only listed for information.
   * Map equality treats 15 and 15.00 as different, so all have the same scale.
   */
  public static Map<String, Decimal> openTerms(Approval_Request__c request) {
    Map<String, Decimal> terms = new Map<String, Decimal>();
    for (String type : TermFields.VALUE.keySet()) {
      if (
        request.get(TermFields.DECISION.get(type)) ==
        PolicyEngine.NEEDS_APPROVAL
      ) {
        Decimal value = (Decimal) request.get(TermFields.VALUE.get(type));
        terms.put(type, value.setScale(2));
      }
    }
    return terms;
  }
}
