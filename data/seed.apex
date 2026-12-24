// Loads the synthetic sales data described in data/README.md.
// Everything runs in one transaction, so a failure leaves no partial data.

Integer existing =
  [SELECT COUNT() FROM Account WHERE Name LIKE 'Synthetic %'] +
  [SELECT COUNT() FROM Product2 WHERE Name LIKE 'Synthetic %'];
if (existing > 0) {
  throw new IllegalArgumentException(
    'Synthetic data already exists. Run data/unseed.apex first.'
  );
}

final List<String> TIERS = new List<String>{ 'SMB', 'Enterprise', 'Strategic' };
final Integer ACCOUNTS_PER_TIER = 10;
final Integer QUOTES_PER_ACCOUNT = 2;
final Integer QUOTES_PER_TIER = ACCOUNTS_PER_TIER * QUOTES_PER_ACCOUNT;
// One amount inside each deal size band of the pricing policy.
final List<Decimal> AMOUNTS = new List<Decimal>{ 20000, 100000, 400000 };
// Share of the quote amount that is Software; the rest is Services.
final List<Decimal> SOFTWARE_SHARES = new List<Decimal>{ 1, 0, 0.75 };
final Date END_DATE = Date.today().addDays(90);

Pricebook2 priceBook = [
  SELECT Id, IsActive
  FROM Pricebook2
  WHERE IsStandard = TRUE
];
if (!priceBook.IsActive) {
  priceBook.IsActive = true;
  update priceBook;
}

List<Product2> products = new List<Product2>{
  new Product2(Name = 'Synthetic Platform License', Family = 'Software'),
  new Product2(Name = 'Synthetic Analytics Add-on', Family = 'Software'),
  new Product2(Name = 'Synthetic Implementation', Family = 'Services'),
  new Product2(Name = 'Synthetic Training', Family = 'Services')
};
List<Decimal> prices = new List<Decimal>{ 1000, 500, 1000, 500 };
for (Product2 product : products) {
  product.IsActive = true;
}
insert products;

Map<String, List<PricebookEntry>> entriesByFamily = new Map<String, List<PricebookEntry>>{
  'Software' => new List<PricebookEntry>(),
  'Services' => new List<PricebookEntry>()
};
List<PricebookEntry> entries = new List<PricebookEntry>();
for (Integer i = 0; i < products.size(); i++) {
  PricebookEntry entry = new PricebookEntry(
    Pricebook2Id = priceBook.Id,
    Product2Id = products[i].Id,
    UnitPrice = prices[i],
    IsActive = true
  );
  entries.add(entry);
  entriesByFamily.get(products[i].Family).add(entry);
}
insert entries;

List<Account> accounts = new List<Account>();
for (Integer i = 0; i < TIERS.size() * ACCOUNTS_PER_TIER; i++) {
  accounts.add(
    new Account(
      Name = 'Synthetic Account ' + String.valueOf(i + 1).leftPad(2, '0'),
      Tier__c = TIERS[i / ACCOUNTS_PER_TIER]
    )
  );
}
insert accounts;

List<Opportunity> opportunities = new List<Opportunity>();
for (Integer i = 0; i < accounts.size() * QUOTES_PER_ACCOUNT; i++) {
  opportunities.add(
    new Opportunity(
      Name = 'Synthetic Opportunity ' + String.valueOf(i + 1).leftPad(2, '0'),
      AccountId = accounts[i / QUOTES_PER_ACCOUNT].Id,
      StageName = 'Proposal/Price Quote',
      CloseDate = END_DATE,
      Pricebook2Id = priceBook.Id
    )
  );
}
insert opportunities;

List<Quote> quotes = new List<Quote>();
for (Integer i = 0; i < opportunities.size(); i++) {
  quotes.add(
    new Quote(
      Name = 'Synthetic Quote ' + String.valueOf(i + 1).leftPad(2, '0'),
      OpportunityId = opportunities[i].Id,
      Pricebook2Id = priceBook.Id,
      ExpirationDate = END_DATE
    )
  );
}
insert quotes;

List<QuoteLineItem> lines = new List<QuoteLineItem>();
for (Integer i = 0; i < quotes.size(); i++) {
  // Restarting per tier gives every tier all nine combinations of size and mix.
  Integer k = Math.mod(i, QUOTES_PER_TIER);
  Decimal amount = AMOUNTS[Math.mod(k, 3)];
  Decimal softwareAmount = amount * SOFTWARE_SHARES[Math.mod(k / 3, 3)];
  Map<String, Decimal> amountByFamily = new Map<String, Decimal>{
    'Software' => softwareAmount,
    'Services' => amount - softwareAmount
  };
  for (String family : amountByFamily.keySet()) {
    Decimal familyAmount = amountByFamily.get(family);
    if (familyAmount > 0) {
      PricebookEntry entry = entriesByFamily.get(family)[Math.mod(k, 2)];
      lines.add(
        new QuoteLineItem(
          QuoteId = quotes[i].Id,
          PricebookEntryId = entry.Id,
          UnitPrice = entry.UnitPrice,
          Quantity = familyAmount / entry.UnitPrice
        )
      );
    }
  }
}
insert lines;
