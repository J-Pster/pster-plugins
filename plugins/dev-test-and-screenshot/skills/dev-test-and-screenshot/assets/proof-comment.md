<!--
Template for the visual proof comment posted by dev-test-and-screenshot.
Fill every <...> slot, delete the guidance comments, keep prose <= 160 words (excluding image lines) in plain English.
Each SCREENSHOT:<file> placeholder MUST be replaced by ![<title>](<assetUrl>) (or a local path for standalone reports) before delivery.
No placeholder, login screen, or account-switch screenshot may remain.
-->

**What changed:** <1 to 2 plain sentences: what it does now, one clause on what it did before, name the screen or setting.>

**Tested locally:** <web: "Chrome (local frontend + backend)" | mobile: "iOS Simulator / Android emulator (<runtime>), local backend">

**How to test:**
1. <where to go / what to click or enter>
   -> Expect: <one visible result>
   ![<short title of the starting state>](SCREENSHOT:<scope>-01-<slug>.png)
2. <next action>
   -> Expect: <one visible result>
   ![<short title>](SCREENSHOT:<scope>-02-<slug>.png)
3. <error or validation path, only if it is part of the change>
   -> Expect: <the visible error message>
   ![<short title>](SCREENSHOT:<scope>-03-<slug>.png)

**Heads-up:** <optional, 1 line, only if the tester cannot reach the feature without it (setting, role to impersonate, record state). Delete otherwise.>

**Not tested locally:** <optional, 1 short line only if a path cannot run locally (real email/SMS, prod-only integration, push/native modules). Delete if everything was tested.>
