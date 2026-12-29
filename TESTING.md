# Verification · v3.6.4

Run from the repository root. The unit tests and local review tool need only Node.js built-ins. Tested with Node.js 24.

```sh
node --check xhs-following-cleanup.user.js
node --test tests/policy.cjs tests/transport.cjs tests/review.cjs
```

The optional browser suite needs a local Chrome installation and Playwright. It launches a temporary headless browser, mocks GM storage, accelerates timers and intercepts page requests. Never point these tests at a signed-in profile. All included fixtures are synthetic.

```sh
npm install --no-save --package-lock=false --ignore-scripts playwright@1.62.1
node tests/capture-browser.cjs
node tests/additional-checks.cjs
```

The additional suite covers direct and nested recommendations, authors with conflicting IDs, paired works, wrong links, pinned-only pages, conflicting times, missing profile evidence, star aliases, a failed final write, outstanding pagination, offline parity and reset. A valid simulated batch must still finish. Missing IDs must stop even with a matching work.

## Identity and scrolling regression

In the additional suite, simulate a virtualized feed that removes its most recent card during scrolling. Require the card to return before accepting the timestamp. Retain lower-page stars and contradictory evidence. Repeat with a previously checked, unverified entry. Test an owner-list prefix with a changed order and total, the candidate on a later page, duplicate avatar or nickname and multiple profile author links, reject a different ID, reused or changed identity signals, a wrong avatar, an expired proof, a pin and a contradictory relationship. Ensure a missing state after a simulated click remains pending.

## Release checks

- Verify exact totals with both pagination flags. A manually typed number alone must not finish a continuing list. Reject partial, duplicate, conflicting or out-of-order data and unresolved requests. Verify reload and identical ordered IDs in both local formats.
- In each exact owner list, vary codes 2 and 3 independently of pin values and visible labels. Preserve stars. On the ordinary view require an explicit following label. On the management view require the all filter with no selection. Verify that missing pins and name mismatches never become automatic candidates.
- Use a fixed observation time for recent, six calendar months, 365 days, exactly 366 days and 366 days plus one millisecond. Check missing dates, unrelated authors, pinned cards, stale records, duplicate inputs and formula-like text.
- Keep regression tests for the non-JSON empty Set literal and escaped strings. Never run page script text in the parser. Check the single relationship click in doUnfollow, in addition to the local file and download controls. It must be preceded by durable pending state and a final identity and relationship check.
- Check imports, local reports, pending work, pause, contention and write failure with test data. Never post account exports, raw responses, real screenshots or URLs with private parameters in an issue.

## Read-only queue tests

Run `node tests/capture-browser.cjs --picker` to verify checkbox sizing, row toggling, keyboard selection and cancellation under a host CSS reset. Run `node tests/capture-browser.cjs --challenge` to include seven challenge checks. A visible slider, a delayed slider and a standalone captcha image must each stop both visits and simulated actions. A hidden template must not block checks. Use `--queue` to include nine additional visit tests, including an absolute start position with gaps. Check order, last-item persistence, pause and resume, count limits, first eligible candidate, star and ID protection, a cancelled final list, expired collection, and owner changes. A completed read-only run must never authorize a relationship action. Node tests also check long queues and expiration during confirmation.

## Confirmed batch tests

Run `node tests/capture-browser.cjs --actions` for the seed, queue tests and 32 batch tests. The full browser suite includes them. Every page, author and relationship is simulated. There is no live action test switch.

The suite checks empty selection, an explicit subset, ordered batches, cancellation, wrong counts, expired evidence, protection, exact date boundaries, imported data, writer contention, storage failure, pauses before and after a click, refresh, missing or ambiguous controls, identity changes, site challenges, rollback and manual resolution. Success needs a new navigation. Already absent, unknown and manually resolved items do not count as successful clicks. Test no real relationships.

## v3.6.4 verification

The local suite passed 72 Node tests, 127 isolated Chrome cases and 38 additional cases. The synthetic action fixtures include the new ID check with a moved candidate, a changed total, duplicate names and avatars, stale proof and missing post-click state. A missing result remains pending.

On signed-in desktop RedNote, the read-only queue revisited two previously unverified profiles in collection order. The scroll returned to the top, both dates matched embedded works, and the checked count stayed constant after reload. That queue was tested on the first v3.6.4 build. Its visit and date code is unchanged in the final build. The first build stopped when the live list order and total differed from the saved list.

The final build matched the same candidate at a different position using the fixed ID, current list row, profile avatar and multiple author links. The read-only check confirmed the relationship, star evidence and saved date. A protected non-candidate could not reuse the proof. Saved and live counts stayed separate. Both exports matched byte-for-byte before and after the identity check, cancellation and reload. A single candidate was checked, unchecked, selected via the row, cancelled, reopened with zero selections and reviewed up to the native input prompt. No text was entered or submitted. No real follow or unfollow was performed. The prompt text, multi-account actions and verification after a click are covered only by synthetic tests. No live mainland-domain test or forced challenge was performed.

## Evidence limits

A signed-in v3.6.1 visit encountered a visible security challenge over an ordinary profile. The prior checks missed it. v3.6.2 adds a check for the observed slider and captcha image before advancing or taking action. On a signed-in v3.6.1 list, clicking the label worked but the site reduced the native checkbox to zero size. v3.6.2 restores the native control and adds a visible selected state. The v3.6.2 local build passed 69 Node tests and 127 isolated Chrome cases. On a signed-in desktop RedNote profile, v3.6.1 stopped at the first eligible candidate. v3.6.2 retained the saved progress and showed a visible 20 × 20 checkbox for that same candidate. Identity, date, default zero selection, selection, deselection, row highlight, cancellation, identical CSV export, reopening with zero selections and opening the native prompt were verified. No text was entered or submitted. The actual prompt text was checked only on simulated pages. The new challenge detection, explicit start position, multi-selection and relationship actions were tested only on synthetic fixtures. v3.6.0 introduced the optional relationship-changing workflow and was checked locally with 66 Node tests and 110 isolated Chrome cases. No real relationship was changed. The website can introduce an extra confirmation, different relationship controls or other behavior that prevents completion. Stop and inspect any unknown result. Never infer successful unfollows from a queued ID or a single changed label.

### Previous read-only baseline

The v3.5.0 read-only panel was tested with Tampermonkey in a signed-in desktop Chrome session on www.rednote.com. The ordinary owner list, official management total, last partial page with a continuing flag, reload, second-tab lock, date sampling, pause and resume, JSON and CSV downloads and local review all passed. The visible list and both exports agreed. Starred accounts stayed protected. Recently active, unstarred accounts were automatically kept even with numeric status 2 and a continuing pagination flag. Unchecked, unprotected accounts stayed under manual review.

This was a sample of author profiles on one account. A separate profile observation exercised the intermediate date range in offline replay. The live queue did not encounter a verified post older than 366 days. The strict boundary and candidate path were tested with synthetic dates. The management collection route was tested on simulated pages in v3.5.0. The mainland domain was not tested live. Neither domain is guaranteed to keep the same page structure or API. No follow or unfollow operation was performed.

Local checks included 66 Node tests and 78 isolated browser cases. Private exports and logged-in session evidence are deliberately excluded from this repository.

For an optional live smoke check, use only an account you control. Back up the old export before replacing a list. Check the owner, version and single panel. Compare official count and list length, reload, then sample up to three known profiles. Check pause and resume, coverage and both downloads locally. Leave all relationship controls untouched. Stop on a login or verification challenge, rate limiting, or a mismatched owner.
