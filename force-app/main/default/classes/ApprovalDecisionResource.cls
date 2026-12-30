/** Lets the console approve or reject a pending request. */
@RestResource(urlMapping='/deal-desk/approvals/*')
global with sharing class ApprovalDecisionResource {
  global class Outcome {
    global String status;
    global String reason;
  }

  /** Answers 409 if the request cannot be decided. */
  @HttpPost
  global static Outcome decide(Boolean approve) {
    Id requestId = ActionInput.toId(
      RestContext.request.requestURI.substringAfterLast('/')
    );
    Outcome outcome = new Outcome();
    if (approve == null) {
      RestContext.response.statusCode = 400;
      outcome.reason = 'Set approve to true or false.';
      return outcome;
    }
    try {
      Approval_Request__c request = approve
        ? ApprovalService.approve(requestId)
        : ApprovalService.reject(requestId);
      outcome.status = request.Status__c;
      outcome.reason = request.Status_Reason__c;
    } catch (ApprovalService.DecisionException error) {
      RestContext.response.statusCode = 409;
      outcome.reason = error.getMessage();
    }
    return outcome;
  }
}
