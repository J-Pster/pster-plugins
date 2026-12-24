"""Template: property tests with Hypothesis (Python). Replace the {{...}} names.

Subject: a pure function {{FUNCTION_UNDER_TEST}}(amount, balances) -> (applied, remainder).
Run counts: set HYPOTHESIS_PROFILE=ci in CI (more examples). A failure prints a minimal example; for a fixed seed
use `@seed(<int>)`, and commit Hypothesis' example database (or the printed `@example`) so the case replays.
"""
import os

from hypothesis import HealthCheck, given, settings, strategies as st

from {{MODULE_PATH}} import {{FUNCTION_UNDER_TEST}}

settings.register_profile("local", max_examples=200, suppress_health_check=[HealthCheck.too_slow])
settings.register_profile("ci", max_examples=2000, suppress_health_check=[HealthCheck.too_slow])
settings.load_profile(os.environ.get("HYPOTHESIS_PROFILE", "ci" if os.environ.get("CI") else "local"))

cents = st.integers(min_value=0, max_value=10**12)
balances = st.lists(cents, max_size=12)


@given(cents, balances)
def test_conserves_money(amount, open_balances):
    applied, remainder = {{FUNCTION_UNDER_TEST}}(amount, open_balances)
    assert sum(applied) + remainder == amount
    assert all(0 <= value <= cap for value, cap in zip(applied, open_balances))


@given(cents, balances)
def test_replay_is_idempotent(amount, open_balances):
    assert {{FUNCTION_UNDER_TEST}}(amount, open_balances) == {{FUNCTION_UNDER_TEST}}(amount, open_balances)
