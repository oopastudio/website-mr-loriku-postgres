# Catalogue naming and categories

How products are named and where they live. The rules are code in `modules/catalogue/naming.ts`; `npm run catalogue:apply` applies them to the database (see the end).

## Product titles

**Format:** `[Gender] [Model or range] [Item type] [Key detail]`

| Part | Rule | Examples |
|---|---|---|
| Gender | Only when the item is cut for one: `Men's`, `Women's`, `Kids`, `Unisex`. Always first. | `Women's Siena Adjustable Waist Straight Leg Pant` |
| Model or range | The maker's name for it, as the maker writes it (`A.T.A.C. 2.0`, `CoolMax`, `Stryke LT`). | `Alpha Fury 8 Side Zip Boot` |
| Item type | Always present, in the singular: Boot, Shoe, Polo, Shirt, Pant, Short, Jacket, Vest, Gloves, Safety Glasses… | `210 Polo`, not `210` |
| Key detail | One feature that tells it apart: sleeve length, Hi-Vis, Day/Night, Waterproof, a height (`8"`). | `Hi-Vis Short Sleeve Traditional Polo` |

**Not in the title:** the brand (it has its own field), the colour and the size (they are variants), ® ™ ©, and the shop it was bought from.

**Writing:** Title Case; short words (and, with, of, for…) lower case; acronyms and model codes stay in capitals (FR, UV, SR, PX, D+N is written Day/Night). Abbreviations are spelt out: S/S → Short Sleeve, L/S → Long Sleeve, HV / Hi Vis → Hi-Vis, SZ → Side Zip, WP → Waterproof, W/Shirt → Work Shirt.

**One exception:** while one item in several colours is still separate products (imported that way from Shopify), each keeps its colour after a dash (`Steeler Zip Safety Boot - Wheat`) so they can be told apart. Merging them into one product with colour variants removes the dash.

## Brands

One spelling per maker: `JB's Wear`, `Syzmik`, `KingGee`, `Biz Corporate`, `Biz Collection`, `5.11 Tactical`, `Original S.W.A.T.`, `Mr. Loriku`. The brand is the maker, never the shop (not Bunnings, IKEA, Anaconda, Shopee).

## Categories

Three levels, coded `TOP-GROUP-ITEM` with three letters each (`PPE-HND-CUT`). Every product sits in exactly one lowest-level category. Codes never change once used; a category that is no longer needed is closed, not deleted or recoded.

| Top level | Holds |
|---|---|
| `WRK` Workwear | Shirts, polos, T-shirts, pants, shorts, jackets, vests, rainwear, coveralls, hoodies and fleece |
| `UNI` Uniforms | Corporate, hospitality and health, school, security, tactical and duty, sport and teamwear |
| `FTW` Footwear | Safety boots, safety shoes, gumboots, duty and tactical boots, work and casual shoes |
| `PPE` Protective equipment | Head, eye and face, hearing, respiratory, hand, body, fall protection |
| `SAF` Workplace safety | First aid, fire and spill, signs and barriers |
| `ACC` Accessories | Caps and hats, socks, belts, bags, name badges, ties and scarves |
| `SRV` Services | Embroidery, name printing, logo setup, alterations (not stock-tracked), printing supplies |

Which category a product goes in: by what it is first, then by brand where the item fits more than one (a 5.11 shirt is `UNI-TAC-SHI`, a Biz Corporate shirt `UNI-COR-SHB`, any other work shirt `WRK-SHT-WOS`). Footwear is always `FTW`, never PPE.

## Applying the rules

```bash
npm run db:backup -- staging
npm run catalogue:apply -- staging --dry-run
npm run catalogue:apply -- staging
```

The dry run writes `exports/dry-run-cleanup-<time>.csv` listing every change and writes nothing to the database. A real run prints a batch name. `npm run catalogue:apply -- --undo <batch>` puts everything back, but keeps any change staff made to a product after the batch ran. Re-importing from Shopify (`npm run db:import`) replaces the catalogue and loses the clean-up.
