import { describe, it } from 'node:test';
import { breakdown } from '../code/fee.ts';
import { toMatchSnapshot } from './_snapshot.ts';

describe('breakdown', () => {
  it('matches the snapshot', () => {
    toMatchSnapshot('breakdown 30 days', breakdown(1999, 30));
  });
});
