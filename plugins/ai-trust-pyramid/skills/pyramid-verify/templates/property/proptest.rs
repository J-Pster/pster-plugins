// Template: property tests with proptest (Rust). Replace the {{...}} names.
// Subject: a pure function {{FUNCTION_UNDER_TEST}}(amount: u64, balances: &[u64]) -> (Vec<u64>, u64).
// Run counts: PROPTEST_CASES=2000 in CI (default 256). A failure writes a regression seed to
// proptest-regressions/ (commit that file: it replays the case forever) and prints the shrunk input.
use proptest::collection::vec;
use proptest::prelude::*;

use {{CRATE_NAME}}::{{FUNCTION_UNDER_TEST}};

const MAX: u64 = 1_000_000_000_000;

proptest! {
    #[test]
    fn conserves_money(amount in 0..=MAX, open in vec(0..=MAX, 0..12)) {
        let (applied, remainder) = {{FUNCTION_UNDER_TEST}}(amount, &open);
        prop_assert_eq!(applied.iter().sum::<u64>() + remainder, amount);
        for (value, cap) in applied.iter().zip(open.iter()) {
            prop_assert!(value <= cap);
        }
    }

    #[test]
    fn replay_is_idempotent(amount in 0..=MAX, open in vec(0..=MAX, 0..12)) {
        prop_assert_eq!({{FUNCTION_UNDER_TEST}}(amount, &open), {{FUNCTION_UNDER_TEST}}(amount, &open));
    }
}
