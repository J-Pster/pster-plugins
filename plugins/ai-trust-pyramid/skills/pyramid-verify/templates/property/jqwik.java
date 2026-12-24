// Template: property tests with jqwik (Java). Replace the {{...}} names.
// Subject: a pure method {{CLASS_UNDER_TEST}}.allocate(long amount, List<Long> balances) returning applied and remainder.
// Run counts: set jqwik.tries.default=2000 for CI (junit-platform.properties or -Djqwik.tries.default=2000).
// A failure prints the seed; replay with @Property(seed = "<seed>") or keep jqwik's database of previous failures.
package {{PACKAGE_NAME}};

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import net.jqwik.api.Arbitraries;
import net.jqwik.api.Arbitrary;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.Provide;

class AllocationProperties {

  @Provide
  Arbitrary<List<Long>> balances() {
    return Arbitraries.longs().between(0L, 1_000_000_000_000L).list().ofMaxSize(12);
  }

  @Provide
  Arbitrary<Long> amounts() {
    return Arbitraries.longs().between(0L, 1_000_000_000_000L);
  }

  @Property
  boolean conservesMoney(@ForAll("amounts") long amount, @ForAll("balances") List<Long> open) {
    var result = {{CLASS_UNDER_TEST}}.allocate(amount, open);
    long applied = result.applied().stream().mapToLong(Long::longValue).sum();
    for (int i = 0; i < open.size(); i++) {
      assertThat(result.applied().get(i)).isBetween(0L, open.get(i));
    }
    return applied + result.remainder() == amount;
  }

  @Property
  boolean replayIsIdempotent(@ForAll("amounts") long amount, @ForAll("balances") List<Long> open) {
    return {{CLASS_UNDER_TEST}}.allocate(amount, open).equals({{CLASS_UNDER_TEST}}.allocate(amount, open));
  }
}
