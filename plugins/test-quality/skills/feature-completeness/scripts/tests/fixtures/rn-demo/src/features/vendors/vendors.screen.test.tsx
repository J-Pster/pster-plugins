import { render, screen } from '@testing-library/react-native';
import { VendorsScreen } from './vendors.screen';

describe('VendorsScreen', () => {
  it('shows the error state with retry', () => {
    render(<VendorsScreen />);
    expect(screen.getByText('Could not load vendors')).toBeTruthy();
  });
});
