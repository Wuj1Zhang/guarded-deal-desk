// Puts the synthetic quotes back to their state after loading: removes their
// commitments, approval requests, and logs, and clears line discounts.

String synthetic = 'Synthetic %';
delete [SELECT Id FROM Commitment__c WHERE Quote__r.Name LIKE :synthetic];
delete [SELECT Id FROM Approval_Request__c WHERE Quote__r.Name LIKE :synthetic];
delete [SELECT Id FROM Decision_Log__c WHERE Quote__r.Name LIKE :synthetic];
delete [SELECT Id FROM Guard_Log__c WHERE Quote__r.Name LIKE :synthetic];

List<QuoteLineItem> lines = [
  SELECT Id
  FROM QuoteLineItem
  WHERE Quote.Name LIKE :synthetic AND Discount != NULL
];
for (QuoteLineItem line : lines) {
  line.Discount = null;
}
update lines;
