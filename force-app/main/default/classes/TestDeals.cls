/** Test data shared by the tests that need a complete quote. */
@IsTest
public class TestDeals {
  private static Map<String, Id> entryByFamily = new Map<String, Id>();

  /** The amount is split evenly over one line per product family. */
  public static Quote insertQuote(
    String tier,
    Decimal amount,
    List<String> families
  ) {
    Account account = new Account(Name = 'Test Account', Tier__c = tier);
    insert account;
    Opportunity opportunity = new Opportunity(
      Name = 'Test Opportunity',
      AccountId = account.Id,
      StageName = 'Prospecting',
      CloseDate = Date.today().addDays(30)
    );
    insert opportunity;
    Quote quote = new Quote(
      Name = 'Test Quote',
      OpportunityId = opportunity.Id,
      Pricebook2Id = Test.getStandardPricebookId(),
      ExpirationDate = Date.today().addDays(60)
    );
    insert quote;
    setLines(quote.Id, amount, families);
    return [
      SELECT ExpirationDate, Opportunity.AccountId
      FROM Quote
      WHERE Id = :quote.Id
    ];
  }

  public static void setLines(
    Id quoteId,
    Decimal amount,
    List<String> families
  ) {
    delete [SELECT Id FROM QuoteLineItem WHERE QuoteId = :quoteId];
    List<QuoteLineItem> lines = new List<QuoteLineItem>();
    for (String family : families) {
      lines.add(
        new QuoteLineItem(
          QuoteId = quoteId,
          PricebookEntryId = entryFor(family),
          Quantity = 1,
          UnitPrice = amount / families.size()
        )
      );
    }
    insert lines;
  }

  public static Commitment__c insertCommitment(
    Id quoteId,
    String type,
    Decimal value,
    String status,
    Date expiresOn
  ) {
    Commitment__c commitment = new Commitment__c(
      Quote__c = quoteId,
      Type__c = type,
      Value__c = value,
      Status__c = status,
      Expires_On__c = expiresOn,
      Policy_Rule__c = 'Enterprise_Small_Software',
      Applied_Auto_Limit__c = 10,
      Applied_Approval_Limit__c = 20,
      Applied_Account_Tier__c = 'Enterprise',
      Applied_Deal_Amount__c = 20000
    );
    insert commitment;
    return commitment;
  }

  public static Approval_Request__c insertPending(
    Id quoteId,
    Decimal discountPercent,
    Decimal freeMonths,
    String level
  ) {
    Approval_Request__c request = new Approval_Request__c(
      Quote__c = quoteId,
      Requested_Discount__c = discountPercent,
      Discount_Decision__c = 'NEEDS_APPROVAL',
      Requested_Free_Months__c = freeMonths,
      Free_Months_Decision__c = freeMonths == null ? null : 'NEEDS_APPROVAL',
      Approver_Level__c = level
    );
    insert request;
    return request;
  }

  /** permissionSet may be null. */
  public static User insertUser(
    String name,
    String profile,
    String permissionSet
  ) {
    User user = new User(
      LastName = name,
      Alias = name.left(8),
      Email = name + '@example.com',
      Username = name + '.' + UserInfo.getOrganizationId() + '@example.com',
      ProfileId = [SELECT Id FROM Profile WHERE Name = :profile].Id,
      TimeZoneSidKey = UserInfo.getTimeZone().getID(),
      LocaleSidKey = 'en_US',
      LanguageLocaleKey = 'en_US',
      EmailEncodingKey = 'UTF-8'
    );
    // Setup records cannot be mixed with deal records without runAs.
    System.runAs(new User(Id = UserInfo.getUserId())) {
      insert user;
      if (permissionSet != null) {
        insert new PermissionSetAssignment(
          AssigneeId = user.Id,
          PermissionSetId = [
            SELECT Id
            FROM PermissionSet
            WHERE Name = :permissionSet
          ]
          .Id
        );
      }
    }
    return user;
  }

  /** For example "DISCOUNT_PCT 10 OFFERED", oldest first. */
  public static String commitments(Id quoteId) {
    List<String> rows = new List<String>();
    for (Commitment__c commitment : [
      SELECT Type__c, Value__c, Status__c
      FROM Commitment__c
      WHERE Quote__c = :quoteId
      ORDER BY Name
    ]) {
      rows.add(
        commitment.Type__c +
          ' ' +
          plain(commitment.Value__c) +
          ' ' +
          commitment.Status__c
      );
    }
    return String.join(rows, ', ');
  }

  /** For example "15% NEEDS_APPROVAL PENDING SALES_MANAGER", oldest first. */
  public static String requests(Id quoteId) {
    List<String> rows = new List<String>();
    for (Approval_Request__c request : [
      SELECT
        Requested_Discount__c,
        Discount_Decision__c,
        Requested_Free_Months__c,
        Free_Months_Decision__c,
        Status__c,
        Approver_Level__c
      FROM Approval_Request__c
      WHERE Quote__c = :quoteId
      ORDER BY Name
    ]) {
      List<String> parts = new List<String>();
      if (request.Requested_Discount__c != null) {
        parts.add(plain(request.Requested_Discount__c) + '%');
        parts.add(request.Discount_Decision__c);
      }
      if (request.Requested_Free_Months__c != null) {
        parts.add(plain(request.Requested_Free_Months__c) + 'mo');
        parts.add(request.Free_Months_Decision__c);
      }
      parts.add(request.Status__c);
      parts.add(request.Approver_Level__c);
      rows.add(String.join(parts, ' '));
    }
    return String.join(rows, ', ');
  }

  private static String plain(Decimal value) {
    return value.stripTrailingZeros().toPlainString();
  }

  private static Id entryFor(String family) {
    if (!entryByFamily.containsKey(family)) {
      Product2 product = new Product2(
        Name = 'Test ' + family,
        Family = family,
        IsActive = true
      );
      insert product;
      PricebookEntry entry = new PricebookEntry(
        Pricebook2Id = Test.getStandardPricebookId(),
        Product2Id = product.Id,
        UnitPrice = 1000,
        IsActive = true
      );
      insert entry;
      entryByFamily.put(family, entry.Id);
    }
    return entryByFamily.get(family);
  }
}
