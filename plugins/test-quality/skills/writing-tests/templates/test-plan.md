# Test plan: <feature or bug> (<ticket>)

Fill sections 1 and 2 **before** reading the implementation. Keep this file outside the repo (scratchpad or the
ticket), never as a report `.md` inside a repo.

## 1. Behaviors (from the spec, the ticket, the owner, the callers)

| id | behavior (input -> expected outcome) | source of the expectation | level | test title | fails if |
|---|---|---|---|---|---|
| B1 | POST /x with valid body by MANAGER of org A -> 201, row persisted with status DRAFT | ticket AC1 | HTTP integration | creates a draft for a manager of the organization | the insert is removed or status defaults change |
| B2 | same body by RESIDENT -> 403; MANAGER on same fixture -> 201 (paired) | permission table `x.create` | HTTP integration | refuses residents and allows managers on the same organization | the permission check is removed |
| B3 | amount 100.00 accepted, 100.01 rejected 400 | DTO `@Max(10000)` cents, AC2 | HTTP integration | rejects an amount one cent above the limit | `<=` becomes `<` |
| ... | | | | | |

## 2. Behaviors added by the code inventory (`feature-completeness`)

An inventory item names a behavior, not its expected outcome. Take the outcome from the spec or the owner; with
neither, the test is labelled `characterization` (never for money, auth or tenancy).

| inventory id | what the code does | expected outcome | expected-outcome source (spec, owner, or `characterization`) | covered by | or why not tested |
|---|---|---|---|---|---|

## 3. Open questions for the owner

- 

## 4. Proof

| test | red evidence (command + failing assertion) | green evidence | probe survivors and verdict |
|---|---|---|---|

## 5. Deliberately not tested

| behavior | reason (trivial, covered at another level by <test>, owner decision) |
|---|---|
