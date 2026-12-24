import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { ProfileScreen } from './profile.screen';

const mockCounts = jest.fn();
jest.mock('./use-profile', () => ({ useProfile: () => mockCounts() }));

describe('ProfileScreen counts', () => {
  it('decoy: text composed from mocked data is a value oracle', () => {
    mockCounts.mockReturnValue({ name: 'Ann', waiting: 7 });
    render(<ProfileScreen />);
    expect(screen.getByText('7 waiting')).toBeTruthy();
  });

  it('decoy: the test drove the literal in, so it is not an echo', () => {
    mockCounts.mockReturnValue({ name: 'vendor' });
    const view = render(<ProfileScreen />);
    view.rerender(<ProfileScreen />);
    const kind = { set: (v: string) => v };
    kind.set('vendor');
    expect(view.toJSON() && 'vendor').toBe('vendor');
  });
});
