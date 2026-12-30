/** Announces deal changes to subscribers. Sent only if the change commits. */
public with sharing class DealEvents {
  public class PublishException extends Exception {
  }

  @TestVisible
  private static List<Deal_Event__e> published = new List<Deal_Event__e>();

  public static void publish(Id quoteId, String eventType, String summary) {
    Deal_Event__e event = new Deal_Event__e(
      Quote_Id__c = quoteId,
      Event_Type__c = eventType,
      Payload_Summary__c = summary
    );
    Database.SaveResult result = EventBus.publish(event);
    if (!result.isSuccess()) {
      throw new PublishException(
        'Could not publish ' + eventType + ': ' + result.getErrors()
      );
    }
    published.add(event);
  }
}
