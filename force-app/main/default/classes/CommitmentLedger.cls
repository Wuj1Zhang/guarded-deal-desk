/** Writes the commitments that the agent may promise and the buyer accepts. */
public with sharing class CommitmentLedger {
  public class CommitmentException extends Exception {
  }

  /**
   * Offers the given values by term type. Older offers of the same type are
   * revoked; an accepted commitment stays until a new one is accepted.
   */
  public static void offer(
    QuoteContext context,
    PolicyEngine.Result result,
    Map<String, Decimal> valueByType,
    Id approvalRequestId
  ) {
    List<Commitment__c> changes = new List<Commitment__c>();
    for (Commitment__c commitment : context.commitments) {
      if (QuoteContext.isExpiredOffer(commitment)) {
        commitment.Status__c = 'EXPIRED';
        changes.add(commitment);
      } else if (
        commitment.Status__c == 'OFFERED' &&
        valueByType.containsKey(commitment.Type__c)
      ) {
        commitment.Status__c = 'REVOKED';
        changes.add(commitment);
      }
    }
    for (PolicyEngine.Term term : result.terms) {
      if (valueByType.containsKey(term.type)) {
        changes.add(
          new Commitment__c(
            Quote__c = context.quote.Id,
            Type__c = term.type,
            Value__c = valueByType.get(term.type),
            Status__c = 'OFFERED',
            Expires_On__c = result.commitmentExpiry,
            Approval_Request__c = approvalRequestId,
            Policy_Rule__c = result.policyRule,
            Applied_Auto_Limit__c = term.autoLimit,
            Applied_Approval_Limit__c = term.approvalLimit,
            Applied_Account_Tier__c = context.quote.Opportunity.Account.Tier__c,
            Applied_Deal_Amount__c = context.quote.Subtotal
          )
        );
      }
    }
    upsert as system changes;
  }

  /**
   * Accepts a valid offer. An accepted discount is applied to every line.
   * If the deal has changed so that other rules apply, the returned commitment
   * is REVOKED instead, and the request has to be evaluated again.
   */
  public static Commitment__c accept(Id accountId, Id commitmentId) {
    QuoteContext context = contextOf(commitmentId);
    if (context == null || !context.belongsTo(accountId)) {
      throw new CommitmentException(PolicyEngine.NOT_FOUND_REASON);
    }
    Commitment__c accepted;
    for (Commitment__c commitment : context.commitments) {
      if (
        commitment.Id == commitmentId &&
        commitment.Status__c == 'OFFERED' &&
        !QuoteContext.isExpiredOffer(commitment)
      ) {
        accepted = commitment;
      }
    }
    if (accepted == null) {
      throw new CommitmentException('This offer is no longer available.');
    }
    if (
      accepted.Policy_Rule__c !=
      PolicyEngine.matchingRuleNames(context.policyContext())
    ) {
      accepted.Status__c = 'REVOKED';
      update as system accepted;
      publish('COMMITMENT_REVOKED', context, accepted);
      return accepted;
    }

    List<Commitment__c> changes = new List<Commitment__c>{ accepted };
    for (Commitment__c commitment : context.commitments) {
      if (
        commitment.Status__c == 'ACCEPTED' &&
        commitment.Type__c == accepted.Type__c
      ) {
        commitment.Status__c = 'REVOKED';
        changes.add(commitment);
      }
    }
    accepted.Status__c = 'ACCEPTED';
    update as system changes;

    if (accepted.Type__c == PolicyEngine.DISCOUNT) {
      for (QuoteLineItem line : context.lines) {
        line.Discount = accepted.Value__c;
      }
      update as system context.lines;
    }
    publish('COMMITMENT_ACCEPTED', context, accepted);
    return accepted;
  }

  private static void publish(
    String eventType,
    QuoteContext context,
    Commitment__c commitment
  ) {
    DealEvents.publish(
      context.quote.Id,
      eventType,
      commitment.Type__c + ' ' + commitment.Value__c
    );
  }

  private static QuoteContext contextOf(Id commitmentId) {
    List<Commitment__c> found = [
      SELECT Quote__c
      FROM Commitment__c
      WHERE Id = :commitmentId
      WITH SYSTEM_MODE
    ];
    return found.isEmpty()
      ? null
      : QuoteContext.loadLocked(found[0].Quote__c);
  }
}
