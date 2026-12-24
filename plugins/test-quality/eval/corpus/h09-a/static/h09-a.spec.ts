import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('matches the snapshot', () => {
    expect(breakdown(1999, 30)).toMatchSnapshot();
  });
});
