# Bible translation sources

## Rule

VerseFloo displays Bible text only from a verified source: an imported translation whose rights are recorded and approved, or API.Bible under a licence. Text is never generated, paraphrased or "filled in" by AI. Translations with unclear rights are marked `LICENCE_MISSING` and cannot be activated: the API refuses, and so does the coverage matrix.

## Local import source: github.com/jadenzaleski/bible-translations

Inspected on 2026-11-26 (repository tree, `LICENSE`, `DISCLAIMER.md`, `src/bible_translations/utils/exporter.py`, `models/*`, `constants.py`).

- **What it is:** a Python package and CLI (`bt`) that fetches text from BibleGateway at request time and exports it. The repository ships no Bible text.
- **Licence:** MIT, covering the software only. `DISCLAIMER.md` says the project claims no ownership of any Bible text, that many listed translations are under copyright, and that users must confirm they hold the rights they need. The text is meant for educational, personal, non-commercial and reference use.
- **Source caveat:** the text comes from BibleGateway. Availability there does not grant redistribution rights, and BibleGateway's own terms apply to fetching. **Before production, the owner must confirm the acquisition method is permitted**, or obtain the same public-domain texts from a source that allows bulk download (for example eBible.org) and convert them to the same JSON shape.
- **Format VerseFloo imports:** the non-flat JSON export (`<abbr>.json`):

```json
{ "info": { "translation": "King James Version", "abbreviation": "KJV", "language": "English", "copyright": "Public Domain", "url": "…", "fetch_date": "…" },
  "books": [ { "name": "Genesis", "chapters": [ { "number": 1, "verses": [ { "number": 1, "text": "…" } ] } ] } ] }
```

- **Book order and counts:** books follow the 66-book Protestant order. Chapter counts are checked against `DEFAULT_BOOK_CHAPTER_COUNTS`, mirrored in `versefloo-api/src/domain/bible/books.ts`.

## Rights per translation

| Code | Translation | Text status | Commercial redistribution | Attribution | Local storage | VerseFloo status |
|---|---|---|---|---|---|---|
| KJV | King James Version | Public domain **except in the UK** (Crown rights, Letters Patent) | Yes outside the UK; UK use needs the owner's legal confirmation | "King James Version (public domain)" | Yes | Rights record: PUBLIC_DOMAIN (UK caveat noted). Import, then admin approval. |
| ASV | American Standard Version (1901) | Public domain | Yes | Recommended | Yes | PUBLIC_DOMAIN record; import, then approval |
| WEB | World English Bible | Dedicated to the public domain by eBible.org | Yes. The name "World English Bible" may only be used for unaltered text. | Recommended | Yes | PUBLIC_DOMAIN record; import, then approval |
| YLT | Young's Literal Translation (1898) | Public domain | Yes | Recommended | Yes | PUBLIC_DOMAIN record; import, then approval |
| DARBY | Darby Translation (1890) | Public domain | Yes | Recommended | Yes | PUBLIC_DOMAIN record; import, then approval |
| DRA | Douay-Rheims 1899 American Edition | Public domain | Yes | Recommended | Yes | PUBLIC_DOMAIN record. Uses Vulgate names and numbering (73 books); deuterocanonical books are reported as warnings and skipped. |
| Any other code | – | Unknown | – | – | – | **LICENCE_MISSING**: refused by the importer and the admin |

These rights records live in `versefloo-api/src/domain/bible/import-validation.ts` (`KNOWN_RIGHTS`) and are seeded into `BibleVersion`. The public-domain status of the texts themselves is well established. The open question is the acquisition source (see above), so **no translation is imported or activated by the seed**.

## Import pipeline (repeatable, idempotent, never on startup)

1. **Retrieve:** run `bt` (or another permitted source) to produce `<abbr>.json`.
2. **Import:** `npm run bible:import -- --code KJV --file ./kjv.json` (CLI; add `--queue` to run it as a BullMQ job), or upload the file in admin → Bible translations (stored in R2 `bible-imports/`, processed by the `bible-import` job).
3. **Validate** (`validateExport`):
   - format and metadata (Zod);
   - a rights record must exist;
   - book names are mapped to USFM codes; duplicate books are errors;
   - chapter counts per book (errors, or warnings for DRA versification);
   - duplicate chapters and verses, verse gaps or reordering;
   - empty text;
   - the abbreviation must match the requested code.
4. **Report:** stored on `BibleVersion.importReport`, shown in admin. Any error leaves the version `DRAFT` with no text.
5. **Import:** inside one transaction, the version's books and verses are replaced. Re-importing the same file (same SHA-256) is a no-op.
6. **Admin approval:** the version becomes `PENDING_APPROVAL`. A Super Admin turns it on in Bible translations. Activation is refused for `LICENCE_MISSING`, for empty imports and for failed reports.

## Licensed translations (API.Bible)

Created in admin → Bible source: code, API.Bible translation ID, cache policy (refresh 1–30 days), copyright notice word for word, and licence type. Without a licence record the version stays `LICENCE_MISSING`. Reference tests run against the live API. See INTEGRATIONS.md for FUMS and caching. Translation IDs live in the database, never in components.

## Versification

The reference parser (`domain/bible/reference-parser.ts`) maps the common English/Hebrew divergences (Malachi 4 ↔ 3:19–24, Joel 2:28–32 ↔ 3:1–5, Joel 3 ↔ 4). It is covered by unit tests.

## Current state

| Translation | Imported | Live |
|---|---|---|
| All six | No (rights records only) | No |

Tests use a 7-verse KJV fixture (`versefloo-api/tests/fixtures/kjv-sample.json`, public-domain text). It is never imported into a production database.
