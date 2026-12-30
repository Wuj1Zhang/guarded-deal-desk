/**
 * Tells the bridge which terms the agent may state on a quote. The decision
 * which offers still stand is made here, so that the guard and the ledger
 * cannot disagree.
 */
@RestResource(urlMapping='/deal-desk/facts/*')
global with sharing class QuoteFactsResource {
  global class Terms {
    global String type;
    global Decimal value;

    private Terms(String type, Decimal value) {
      this.type = type;
      this.value = value;
    }
  }

  global class Facts {
    global String quoteName;
    global Decimal total;
    /** Accepted commitments and offers that still stand. */
    global List<Terms> committed = new List<Terms>();
    /** Null if no request is waiting for a decision. */
    global Id pendingRequestId;
    /** Terms of the latest approval request, whatever its status. */
    global List<Terms> requested = new List<Terms>();
  }

  /** Answers 404 for a missing quote and for a quote of another account. */
  @HttpGet
  global static Facts get() {
    String quoteId = RestContext.request.requestURI.substringAfterLast('/');
    QuoteContext context = QuoteContext.loadLocked(ActionInput.toId(quoteId));
    if (
      context == null ||
      !context.belongsTo(
        ActionInput.toId(RestContext.request.params.get('accountId'))
      )
    ) {
      RestContext.response.statusCode = 404;
      return null;
    }

    Facts facts = new Facts();
    facts.quoteName = context.quote.Name;
    facts.total = context.quote.Subtotal;
    for (Commitment__c commitment : context.commitments) {
      if (
        commitment.Status__c == 'ACCEPTED' || context.isValidOffer(commitment)
      ) {
        facts.committed.add(
          new Terms(commitment.Type__c, commitment.Value__c)
        );
      }
    }
    facts.pendingRequestId = context.pendingRequest?.Id;
    if (context.latestRequest != null) {
      Map<String, Decimal> terms = ApprovalService.openTerms(
        context.latestRequest
      );
      for (String type : terms.keySet()) {
        facts.requested.add(new Terms(type, terms.get(type)));
      }
    }
    return facts;
  }
}
