// Template: property tests with rapid (Go). Replace the {{...}} names.
// Subject: a pure function {{FUNCTION_UNDER_TEST}}(amount int64, balances []int64) (applied []int64, remainder int64).
// Run counts: go test -rapid.checks=2000 in CI (default 100). A failure prints the shrunk case and a seed;
// replay it with: go test -run <TestName> -rapid.seed=<seed>
package {{PACKAGE_NAME}}

import (
	"reflect"
	"testing"

	"pgregory.net/rapid"
)

func TestConservesMoney(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		amount := rapid.Int64Range(0, 1_000_000_000_000).Draw(t, "amount")
		open := rapid.SliceOfN(rapid.Int64Range(0, 1_000_000_000_000), 0, 12).Draw(t, "balances")
		applied, remainder := {{FUNCTION_UNDER_TEST}}(amount, open)
		var sum int64
		for i, v := range applied {
			if v < 0 || v > open[i] {
				t.Fatalf("row %d applied %d outside [0,%d]", i, v, open[i])
			}
			sum += v
		}
		if sum+remainder != amount {
			t.Fatalf("applied %d + remainder %d != amount %d", sum, remainder, amount)
		}
	})
}

func TestReplayIsIdempotent(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		amount := rapid.Int64Range(0, 1_000_000_000_000).Draw(t, "amount")
		open := rapid.SliceOfN(rapid.Int64Range(0, 1_000_000_000_000), 0, 12).Draw(t, "balances")
		a1, r1 := {{FUNCTION_UNDER_TEST}}(amount, open)
		a2, r2 := {{FUNCTION_UNDER_TEST}}(amount, open)
		if r1 != r2 || !reflect.DeepEqual(a1, a2) {
			t.Fatalf("the same request produced two different results")
		}
	})
}
