// Deletes the synthetic sales data loaded by data/seed.apex. Only names that
// start with "Synthetic " are selected. Quotes, their line items, commitments,
// and approval requests are deleted with their opportunity, and price book
// entries with their product.

delete [SELECT Id FROM Opportunity WHERE Name LIKE 'Synthetic %'];
delete [SELECT Id FROM Account WHERE Name LIKE 'Synthetic %'];
delete [SELECT Id FROM Product2 WHERE Name LIKE 'Synthetic %'];
