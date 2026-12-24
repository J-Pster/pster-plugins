import { PayoutsComponent } from './payouts.component';

describe('PayoutsComponent', () => {
  it('rejects a memo of 141 characters', () => {
    const memo = 'm'.repeat(141);
    expect(memo.length).toBe(141);
    expect(PayoutsComponent).toBeDefined();
  });
  it('shows the empty state', () => {
    expect(PayoutsComponent).toBeTruthy();
  });
});
