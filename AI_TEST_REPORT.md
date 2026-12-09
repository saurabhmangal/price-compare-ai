# Price Compare AI: live accuracy test (LLM pick, agent and rules)

**Run:** 8 Dec 2026, 14:29–15:07 IST, on the user's Windows PC, against the live Flipkart, Myntra and Meesho search pages.
The extension's own test runner (`aitest.html`) drove it end to end through Claude Code 2.1.322. LLM pick used
Claude Haiku 5.5 and the agent used Claude Sonnet 5.5, both with the default settings (25 listings per site; 4 turns and
$0.10 per LLM search; 16 turns and $0.75 per agent search).

**Products:** the same 50 products as round 3 of the rule-based test (9 categories). Each was run once in LLM-pick mode
and once in agent mode: **100 searches, 100 completed, 0 errors, 0 usage-limit waits.**

## Headline

| | Flipkart | Myntra | Meesho | **All sites** | Wrong pick | Missed | Can't judge (❔) |
|---|---|---|---|---|---|---|---|
| **LLM pick** (Haiku, 1 call) | 45/50 | 48/50 | 48/50 | **141/150 = 94.0%** | 3 | 0 | 6 |
| **Agent** (Sonnet, tools) | 46/50 | 49/50 | 49/50 | **144/150 = 96.0%** | 1 | 0 | 5 |
| **Rules** (matcher v2.2, same listings as LLM pick) | 45/50 | 47/50 | 48/50 | **140/150 = 93.3%** | 3 | 1 | 6 |

| | Tokens per search | Cost per search | Time per search | Cost of all 50 |
|---|---|---|---|---|
| **LLM pick** | 7,192 (max 8,855) | $0.0015 (≈ ₹0.15) | 12.7 s (median 11.6) | $0.077 (≈ ₹7) |
| **Agent** | 24,956 (max 43,439) | $0.042 (≈ ₹4.0) | 22.0 s (median 14.7) | $2.09 (≈ ₹199) |
| **Rules** | none | free | instant once the pages are read | free |

**What this shows:**

- **All three are about equally accurate on these products.** The gaps are 1 to 4 answers out of 150, too few to call
  one method better.
- **They make different kinds of mistakes.** The rules sometimes accept the wrong kind of item, such as a blade refill
  pack for a razor. LLM pick sometimes accepts a listing it has doubts about. The agent compares prices, which catches
  copies, but once it guessed.
- **The agent costs about 27 times as much per search as LLM pick.** It is about 3.5 times as many tokens on a model
  that costs more per token.

**This is not a held-out test.** These are the round-3 products. The rules were fixed on them (v2.2), and the AI prompts
were written afterwards with the same matching rules in mind. The pages were fresh, read 2 days after round 3.

A check is **correct** when the answer is either (a) the listing that really is the searched product, at the price on
the site, or (b) "not available" when the site does not list that product. This is the same definition as earlier
rounds. Answers marked ❔ are counted as not correct; if they were all counted as right, the scores would be:

| | Score with ❔ counted as right |
|---|---|
| LLM pick | 98.0% |
| Agent | 99.3% |
| Rules | 97.3% |

## How it was run and judged

- **What each method saw:**
  - **LLM pick:** read the three sites in background tabs and made one Claude call.
  - **Rules:** the rule matcher scored exactly the same listings, so LLM pick and the rules are compared on identical
    pages.
  - **Agent:** ran its own searches 15–23 minutes later through its tools, so its pages can differ slightly.
- **Judging:**
  - Every chosen listing was read: its title, plus the URL words on Meesho, where titles are generic.
  - For every "not available" answer, the listings on the page were checked.
  - Doubtful cases are recorded with a reason in `test-results/judgments.json`. Every answer, with the listings each
    method saw, is in `test-results/ai-test-results.json`. Both files are in this folder.
- **Rules carried over from round 3:**
  - A variant of a named model is not that model: PIC 20 Neo or WIZ is not the PIC 20, Pebble Keys 2 K380s is not the
    K380, and Wave Call 2 Plus is not the Wave Call 2.
  - A Meesho listing with the brand in its URL words counts as that brand.
- **New in this round:**
  - When every listing of the product is **out of stock** (OnePlus 12R and Narzo 70 Pro 5G on Flipkart), two answers
    are accepted. "Not available" (LLM pick, rules) is accepted, and so is "found" with the item flagged out of stock
    (agent).
  - One case could reasonably go either way, and both answers were accepted: Myntra listed only a Wipro 9 W **Wi-Fi
    smart** bulb.

## Tokens, cost and time

| | LLM pick | Agent |
|---|---|---|
| Model | Claude Haiku 5.5 | Claude Sonnet 5.5 |
| Searches completed | 50/50 | 50/50 |
| Tokens per search: mean / median / max | 7,192 / 7,218 / 8,855 | 24,956 / 21,030 / 43,439 |
| All 50 searches: cache write / cache read / output / uncached input | 237,523 / 65,170 / 56,787 / 100 | 377,306 / 820,096 / 50,036 / 340 |
| Cost per search: mean / max | $0.00153 / $0.0022 | $0.0418 / $0.0682 |
| Cost for 50 searches | $0.077 (≈ ₹7) | $2.09 (≈ ₹199) |
| Cost per correct answer | $0.0005 | $0.0145 |
| Time per search: mean / median / slowest | 12.7 / 11.6 / 32.3 s | 22.0 / 14.7 / 221.7 s |
| Claude's own time per search (mean) | 5.6 s | 12.5 s |
| Turns per search | 2 | 5.6 on average (max 8) |
| Tool calls per search | none | 4.6 on average (max 7); 11 searches made extra searches |

- **Whole test:** 1,607,358 tokens; $2.17, about ₹206 at ₹95 to the dollar.
- **Where the dollar figures come from:** Claude Code's own cost estimate at API prices. With an API key, that is
  roughly what you are billed. With a Claude plan login, the searches count against your plan's usage limits instead,
  and the dollar figure is the API-equivalent value. Settings → *Connection to Claude* shows which login is in use.
- **LLM pick:** most of its tokens are **cache writes**. Each search sends 50–75 new listings, so its prompt is new every
  time.
- **Agent:** most of its tokens are **cache reads**. On every turn it re-reads the conversation so far, which is cheap per
  token but adds up over about 6 turns.
- **Slowest agent search (Logitech K380, 3.7 minutes):** the Claude API was busy for about 3 minutes. Claude Code
  retried six times on its own, and the search then finished normally.
- The runner waited 4 seconds between searches. Including that, the whole test took 38 minutes.

## Where the three differ

LLM pick and the agent gave the same answer in 125 of 150 checks. In 6 checks one found a listing and the other did not,
and in 19 both found the product but chose different listings.

| Case | LLM pick | Agent | Rules |
|---|---|---|---|
| Meesho, AirPods Pro 2: a ₹907 "airpods pro 2nd gen" listing with no Apple brand | ❌ took it (low confidence) | ✅ rejected it: "far below Apple's price" | ✅ rejected it (no brand) |
| Flipkart, Dove Intense Repair 340ml: one listing, ₹1,248, no size stated | ❌ took it, with a warning that it may be a larger pack | ✅ rejected it on price | ✅ rejected it (no size) |
| Myntra, Prestige PIC 20: only Neo, WIZ and 20.0 Plus variants listed | ❌ took the PIC 20 Neo | ✅ not found | ❌ took the PIC 20 WIZ |
| Flipkart, Prestige PIC 20: titles give only wattage, not the model | ❔ not found | ❌ took a 1200 W cooktop, guessing it was the PIC 20 (which is 1600 W) | ❔ not found |
| Flipkart, Gillette Mach3 Razor | ✅ ₹181 razor | ✅ ₹181 razor | ❌ a 2-cartridge **refill pack** |
| Meesho, Sonata Men Analog Watch: generic watches whose URLs repeat "sonata watch 50 rupees watch" | ✅ not found | ✅ not found | ❌ took one |
| Myntra, Milton Duo DLX 1000: listed as "Duo DLX … Flask - 1L" | ✅ found | ✅ found | ❌ missed (the title says 1L, not 1000) |
| Flipkart, OnePlus 12R and Narzo 70 Pro 5G: every phone listing out of stock | not found | cheapest, flagged out of stock | not found |

- **The agent checks plausibility.** It compared prices against what the real product costs, which caught the AirPods
  copy and the oversized Dove bottle. It also searched again with a reworded query in 11 searches, for example
  "Logitech K380 Multi-Device Bluetooth Keyboard". Its one error was a guess, made with low confidence and a caveat
  that the model could not be confirmed.
- **LLM pick sometimes keeps a listing it doubts.** In two of its three errors it named the doubt itself (low
  confidence; "may be a larger pack") but still returned the listing.
- **The rules can't tell what kind of thing a listing is.** A refill pack, a keyword-stuffed generic watch and "1L"
  versus "1000" are all things the models handled.

### Confidence was a good signal

| Confidence | LLM pick | Agent |
|---|---|---|
| **high** | 94 of 94 right | 77 of 77 right |
| **medium** | 44 of 48 right | 58 of 61 right |
| **low** | 3 of 8 right | 6 of 9 right |

Every wrong pick by the models was medium or low confidence; 3 agent answers had no confidence (all right).
Showing low-confidence picks as "please check" rather than as a match would have flagged:

- 2 of the 4 wrong picks;
- 5 of the 10 picks that cannot be judged;
- but also 7 correct picks.

### AI picks the cheapest matching listing, and sometimes a smaller pack

- **LLM pick's listing was often cheaper.** In 75 checks where both LLM pick and the rules found the right product,
  LLM pick's listing was cheaper in 44, the same price in 30 and dearer in 1. The median was 35% lower.
- **Sometimes that is the same item for less**, for example:
  - Maybelline Colossal Kajal: ₹159 vs ₹243
  - HRX track pants with the same title: ₹368 vs ₹585
- **Often it is a smaller variant**, because the search named no size:
  - a 10-piece Cello dinner set (₹749) vs 34 pieces (₹1,899)
  - one Godrej Aer block (₹69) vs a 5-pack (₹297)
  - Plum face wash 50 ml (₹182) vs 100 ml (₹263)
  - the Hindi edition of *Rich Dad Poor Dad* on Meesho
- **The "lowest" across sites can therefore compare different pack sizes.** The cards show the full title, but the
  prompt could ask the model to choose like-for-like variants across sites.

## Errors

**LLM pick (3):**

- **Meesho, Apple AirPods Pro 2:** picked a ₹907 copy (no Apple brand). The confidence was low.
- **Myntra, Prestige PIC 20 Induction Cooktop:** picked the PIC 20 **Neo**, a different model.
- **Flipkart, Dove Intense Repair Shampoo 340ml:** picked a ₹1,248 listing with no size; the price fits a 1 L bottle.

**Agent (1):**

- **Flipkart, Prestige PIC 20 Induction Cooktop:** picked a 1200 W cooktop, saying it believed this was the PIC 20 spec.
  The confidence was low, with a caveat that the model was unconfirmed.

**Rules, matcher v2.2 (4):**

- **Myntra, Prestige PIC 20:** picked the PIC 20 **WIZ**. This is the same error as round 3 and was not fixed in v2.2.
- **Myntra, Milton Duo DLX 1000:** missed a "Duo DLX … Flask - 1L". This is the same miss as round 3 and was not fixed.
- **Flipkart, Gillette Mach3 Razor:** picked a cartridge refill pack. This is new: in round 3 it picked a razor (₹173).
- **Meesho, Sonata Men Analog Watch:** picked a generic watch because its URL is stuffed with "sonata watch". This is new.

### Can't be judged from the page (❔)

These are the same kinds of case as round 3: a word in the search is not on the listing.

| Product and site | What's missing | LLM pick / agent | Rules |
|---|---|---|---|
| Flipkart, Prestige PIC 20 | Titles give only "Prestige 1600 W Induction Cooktop", no model | LLM pick: not found (the agent's 1200 W pick is counted as wrong) | not found |
| Myntra, Wrangler Men Regular Fit Jeans | No listing states the fit | picked one, low confidence | not found |
| Flipkart, Peter England Men Formal Trousers | No listing says "formal" | picked one, with a caveat | not found |
| Flipkart, Woodland Men Leather Boots | No listing says "leather" | picked one, with a caveat | not found |
| Meesho, Campus Men Running Shoes | Only Campus "sports shoes" | picked one, with a caveat | not found |
| Flipkart, Cetaphil Gentle Skin Cleanser 125ml | ₹320 listing with no size | picked it, with a caveat | not found |

### Other notes

- **Flipkart, OnePlus 12R and Realme Narzo 70 Pro 5G:** every phone listing was out of stock on 8 Dec. Round 3 found the
  OnePlus 12R in stock at ₹39,999. All three ignored the back panels listed alongside, at about ₹650–1,200.
- **Flipkart, Logitech K380:** only the newer Pebble Keys 2 K380s is listed now. All three said not found.
- **Meesho, Samsung 25W Travel Adapter:** all Samsung 25W listings are from third-party sellers, at ₹327–1,194. As in round 3, they
  are accepted as Samsung 25W adapters, though authenticity cannot be judged from the listing. The agent picked the
  ₹327 one and flagged it as a possible copy.
- **Flipkart, Jockey Men Briefs Pack of 3:** LLM pick chose a "Pack of 3" listed at ₹220. The agent passed it over
  because its MRP (₹419) looks too low for a 3-pack, and took one at ₹379.
- **Myntra, Park Avenue Voyage Deodorant:**
  - LLM pick chose the Voyage body spray (₹250).
  - The agent and the rules chose the Mega Voyage perfume spray (₹152), which round 3 accepted.
- **Meesho, Aurelia Women Kurta:** several listings carry "aurelia" only in the seller's URL words. They were accepted,
  as Meesho brand matches were in round 3.

## Results for all 50 products

Each cell reads **LLM pick / agent / rules**:

- "—" means not available.
- ❌ is wrong or missed, and ❔ can't be judged; every other answer is correct.
- ᵒ means the item was found but flagged out of stock.

| # | Product | Category | Flipkart | Myntra | Meesho |
|---|---|---|---|---|---|
| 1 | Samsung Galaxy S24 FE | Electronics | ₹39,999 / ₹39,999 / ₹39,999 | — / — / — | — / — / — |
| 2 | Apple AirPods Pro 2 | Electronics | ₹19,990 / ₹19,990 / ₹19,990 | — / — / — | ₹907❌ / — / — |
| 3 | OnePlus 12R | Electronics | — / ₹33,488ᵒ / — | — / — / — | — / — / — |
| 4 | Realme Narzo 70 Pro 5G | Electronics | — / ₹17,999ᵒ / — | — / — / — | — / — / — |
| 5 | boAt Wave Call 2 | Electronics | — / — / — | — / — / — | — / — / — |
| 6 | Sony WH-1000XM5 | Electronics | ₹26,990 / ₹26,990 / ₹26,990 | — / — / — | — / — / — |
| 7 | Amazfit Bip 5 | Electronics | — / — / — | — / — / — | — / — / — |
| 8 | Logitech K380 Keyboard | Electronics | — / — / — | — / — / — | — / — / — |
| 9 | Samsung 25W Travel Adapter | Electronics | ₹799 / ₹799 / ₹799 | ₹1,699 / ₹1,699 / ₹1,699 | ₹636 / ₹327 / ₹636 |
| 10 | Kindle Paperwhite | Electronics | — / — / — | — / — / — | — / — / — |
| 11 | Canon PG-47 Ink Cartridge | Electronics | ₹737 / ₹737 / ₹737 | — / — / — | — / — / — |
| 12 | TP-Link Archer C6 Router | Electronics | ₹2,999 / ₹2,999 / ₹2,999 | — / — / — | — / — / — |
| 13 | Philips GC1905 Steam Iron | Home & Kitchen | ₹1,421 / ₹1,421 / ₹1,421 | ₹1,849 / ₹1,849 / ₹1,849 | — / — / — |
| 14 | Bajaj Rex 500W Mixer Grinder | Home & Kitchen | ₹1,999 / ₹1,999 / ₹1,999 | ₹2,499 / ₹2,499 / ₹2,499 | — / — / — |
| 15 | Prestige PIC 20 Induction Cooktop | Home & Kitchen | —❔ / ₹1,699❌ / —❔ | ₹2,330❌ / — / ₹2,685❌ | — / — / — |
| 16 | Milton Duo DLX 1000 Bottle | Home & Kitchen | ₹1,082 / ₹1,082 / ₹1,091 | ₹1,091 / ₹1,091 / —❌ | — / — / — |
| 17 | Cello Opalware Dinner Set | Home & Kitchen | ₹749 / ₹749 / ₹1,899 | ₹573 / ₹573 / ₹2,115 | — / — / — |
| 18 | Hawkins Contura Pressure Cooker 3 Litre | Home & Kitchen | ₹1,589 / ₹1,589 / ₹1,589 | ₹1,597 / ₹1,597 / ₹1,597 | — / — / — |
| 19 | Pigeon Non Stick Tawa | Home & Kitchen | ₹676 / ₹676 / ₹957 | — / — / — | — / — / — |
| 20 | Wipro 9W LED Bulb | Home & Kitchen | ₹115 / ₹115 / ₹251 | — / — / ₹2,190 | — / — / — |
| 21 | Signoraware Lunch Box | Home & Kitchen | ₹199 / ₹199 / ₹898 | ₹142 / ₹142 / ₹552 | ₹433 / ₹218 / ₹680 |
| 22 | Godrej Aer Pocket Air Freshener | Home & Kitchen | ₹127 / ₹127 / ₹411 | — / — / — | ₹69 / ₹69 / ₹297 |
| 23 | Wrangler Men Regular Fit Jeans | Fashion | ₹899 / ₹899 / ₹899 | ₹3,699❔ / ₹3,699❔ / —❔ | — / — / — |
| 24 | Peter England Men Formal Trousers | Fashion | ₹683❔ / ₹683❔ / —❔ | ₹999 / ₹999 / ₹1,057 | — / — / — |
| 25 | Van Heusen Men Formal Shirt | Fashion | ₹839 / ₹781 / ₹949 | ₹959 / ₹959 / ₹959 | — / — / — |
| 26 | Jockey Men Briefs Pack of 3 | Fashion | ₹220 / ₹379 / ₹617 | ₹549 / ₹549 / ₹579 | — / — / — |
| 27 | Woodland Men Leather Boots | Footwear | ₹2,294❔ / ₹2,294❔ / —❔ | ₹2,747 / ₹2,747 / ₹2,747 | — / — / — |
| 28 | Campus Men Running Shoes | Footwear | ₹780 / ₹780 / ₹1,199 | ₹873 / ₹873 / ₹873 | ₹1,300❔ / ₹1,300❔ / —❔ |
| 29 | Sparx Men Sandals | Footwear | ₹509 / ₹566 / ₹704 | ₹499 / ₹499 / ₹975 | ₹566 / ₹566 / ₹659 |
| 30 | Red Tape Men Sneakers | Footwear | ₹773 / ₹773 / ₹980 | ₹887 / ₹787 / ₹937 | — / — / — |
| 31 | Libas Women Kurta Set | Fashion | ₹789 / ₹709 / ₹1,649 | ₹949 / ₹999 / ₹1,599 | — / — / — |
| 32 | Roadster Men Denim Jacket | Fashion | ₹864 / ₹863 / ₹864 | ₹799 / ₹799 / ₹1,080 | — / — / — |
| 33 | HRX Men Track Pants | Fashion | ₹368 / ₹368 / ₹585 | ₹409 / ₹372 / ₹648 | — / — / — |
| 34 | Aurelia Women Kurta | Fashion | ₹489 / ₹489 / ₹599 | ₹720 / ₹678 / ₹760 | ₹319 / ₹319 / ₹832 |
| 35 | Casio A158WA Watch | Accessories | ₹1,893 / ₹1,893 / ₹1,893 | — / — / — | — / — / — |
| 36 | Sonata Men Analog Watch | Accessories | ₹695 / ₹695 / ₹1,495 | ₹600 / ₹600 / ₹2,095 | — / — / ₹367❌ |
| 37 | American Tourister Backpack | Bags | ₹640 / ₹640 / ₹999 | ₹580 / ₹580 / ₹1,909 | ₹485 / ₹485 / ₹537 |
| 38 | Safari Pentagon 65 cm Trolley Bag | Bags | — / — / — | — / — / — | — / — / — |
| 39 | Lavie Women Handbag | Bags | ₹649 / ₹649 / ₹1,299 | ₹899 / ₹899 / ₹899 | ₹846 / ₹846 / ₹863 |
| 40 | Cetaphil Gentle Skin Cleanser 125ml | Beauty | ₹320❔ / ₹320❔ / —❔ | ₹752 / ₹752 / ₹752 | — / — / — |
| 41 | Dove Intense Repair Shampoo 340ml | Beauty | ₹1,248❌ / — / — | — / — / — | ₹419 / ₹419 / ₹419 |
| 42 | Plum Green Tea Face Wash | Beauty | ₹179 / ₹179 / ₹179 | ₹159 / ₹159 / ₹269 | ₹182 / ₹182 / ₹263 |
| 43 | Maybelline Colossal Kajal | Beauty | ₹159 / ₹159 / ₹243 | ₹125 / ₹125 / ₹125 | ₹183 / ₹183 / ₹183 |
| 44 | Gillette Mach3 Razor | Personal care | ₹181 / ₹181 / ₹302❌ | ₹202 / ₹247 / ₹202 | ₹191 / ₹191 / ₹228 |
| 45 | Park Avenue Voyage Deodorant | Personal care | ₹153 / ₹153 / ₹153 | ₹250 / ₹152 / ₹152 | ₹219 / ₹219 / ₹219 |
| 46 | Ikigai Book | Books | ₹149 / ₹149 / ₹229 | — / — / — | ₹87 / ₹87 / ₹131 |
| 47 | Rich Dad Poor Dad Book | Books | ₹124 / ₹124 / ₹124 | — / — / — | ₹101 / ₹101 / ₹126 |
| 48 | LEGO Classic 10696 | Toys | — / — / — | — / — / — | — / — / — |
| 49 | Kore PVC Dumbbells 5kg | Sports | — / — / — | — / — / — | — / — / — |
| 50 | Parker Vector Pen | Stationery | ₹280 / ₹280 / ₹357 | — / — / — | ₹715 / ₹715 / ₹831 |

## Running the test again

1. Open `aitest.html` from the extension: the *Accuracy test* link in the popup or Settings, or `chrome-extension://igcmfadgokmcnledogjhnfmdiipifkkl/aitest.html`.
2. Keep or edit the product list, choose the modes, and start the test.
3. The runner handles the run unattended:
   - It opens the compare page for each product in a background tab.
   - It waits out Claude usage limits, using the reset time from the error or backing off for 2 to 60 minutes.
   - It saves a checkpoint after every search, so it can resume.
   - It keeps the PC awake.
4. Results are written to `test-results/ai-test-results.json` and `test-results/ai-test-status.json` in the extension
   folder.
5. To summarise them:
   - `python3 tests/analyze_results.py test-results/ai-test-results.json --stats` prints tokens, cost and time.
   - `--product N` prints LLM pick, rules and agent side by side with the candidate listings, for judging.
