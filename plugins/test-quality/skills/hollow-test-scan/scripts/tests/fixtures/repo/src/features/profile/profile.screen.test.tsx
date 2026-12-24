import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { ProfileScreen } from './profile.screen';

jest.mock('./use-profile', () => ({ useProfile: () => ({ name: 'Ann Lee', email: 'ann@example.com' }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('axios');

describe('ProfileScreen', () => {
  it('rntl render echo', () => {
    render(<ProfileScreen />);
    expect(screen.getByText('Ann Lee')).toBeTruthy();
  });

  it('rntl implicit getBy', () => {
    render(<ProfileScreen />);
    screen.getByText('Profile');
  });

  it('rntl presence with toBeTruthy', () => {
    render(<ProfileScreen />);
    expect(screen.getByText('Profile')).toBeTruthy();
  });

  it('decoy: shows one state and hides the other', () => {
    render(<ProfileScreen />);
    expect(screen.getByText('Profile')).toBeTruthy();
    expect(screen.queryByText('Loading')).toBeNull();
  });

  it('decoy: exact text content', () => {
    render(<ProfileScreen />);
    expect(screen.getByRole('header')).toHaveTextContent('Your profile');
  });
});
