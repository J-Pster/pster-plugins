<!--
Bug-fix variant of the visual proof comment (dev-test-and-screenshot).
Each path gets a BEFORE and AFTER shot from real local reproduction. Keep prose <= 140 words (excluding image lines) in plain English.
If the bug cannot be reproduced locally any more, drop the Before lines and note why in one line under **Not tested locally:**.
Each SCREENSHOT:<file> placeholder MUST be replaced by ![<title>](<assetUrl>) (or a local path for standalone reports) before delivery.
No placeholder, login screen, or account-switch screenshot may remain.
-->

**Problem:** <1 plain sentence: what the user saw go wrong and on which screen.>

**Root cause:** <1 plain sentence, no code or file names.>

**Fix:** <1 plain sentence: what the product does now.>

**Tested locally:** <web: "Chrome (local frontend + backend)" | mobile: "iOS Simulator / Android emulator (<runtime>), local backend">

**Before and after:**
1. <short path name, e.g. "Submit a form with a duplicate entry">
   - Before: <what went wrong>
     ![Before: <short title>](SCREENSHOT:<scope>-01-before-<slug>.png)
   - After: <what happens now>
     ![After: <short title>](SCREENSHOT:<scope>-02-after-<slug>.png)

**Heads-up:** <optional, 1 line, only if the tester cannot reach the screen without it. Delete otherwise.>

**Not tested locally:** <optional, 1 short line only if something could not run locally. Delete otherwise.>
