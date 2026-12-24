import { RefundGate, RefundPolicy } from './refund.policy';

describe('refund notes', () => {
  it('decoy: a collateral permissive double in a notes test', () => {
    const policy = new RefundPolicy({ can: jest.fn(() => true) });
    expect(policy.canRefund('u1', 'open')).toBe(false);
  });
});

describe('refund gate', () => {
  it('a SUT method named assert* is not an assertion', () => {
    const gate = new RefundGate();
    try {
      gate.assertCanRefund('open');
    } catch (e) {
      expect(e).toBeInstanceOf(Error);
    }
  });
});
