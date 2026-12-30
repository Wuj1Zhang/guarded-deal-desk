# Pricing policy notes

The policy table is deployed as `Pricing_Policy__mdt` and applied by the
`PolicyEngine` class. All policy numbers are synthetic and are not industry
benchmarks.

## Known limitations

- **Mixed quotes.** Policy rules are kept per product family, but a discount is
  requested for the whole quote. When a quote contains more than one family, the
  engine takes the lowest auto-approve limit and the lowest approval limit among
  the matching rules. A small Services line can therefore lower the limits for a
  quote that is mostly Software.
- **Payment terms have a hard cap.** A request above the longest payment term for
  the account tier is countered at that cap. It cannot be sent for approval, so a
  legitimate exception has to be handled outside the agent.
- **The approver depends on deal size only.** The size of the requested discount
  does not change who approves it. A deep discount on a small deal goes to the
  same approver as a shallow one.
- **Free months assume a 12-month contract.** The limits treat one free month as
  roughly an 8.3% discount (1/12). Contract length is not modeled, so the same
  free month costs relatively more on a shorter contract and less on a longer one.
- **USD only.** Deal size bands are compared with `Quote.Subtotal` as a plain
  number. There is no currency conversion.
- **An open term can hold back a new one.** A new approval request also carries
  the terms still waiting on the old one. If the quote has changed so that an old
  term is no longer allowed, the whole request becomes invalid and the buyer has
  to ask again.
- **Approvers are not tiered.** A request stores the level that should decide it,
  but one permission covers every level. Anyone who has it can approve any
  request.
