import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateWidgetDto } from './create-widget.dto';

describe('CreateWidgetDto', () => {
  const errorsFor = (o: object) => validateSync(plainToInstance(CreateWidgetDto, o)).map((e) => e.property);
  it('accepts a 100-char name', () => {
    expect(errorsFor({ name: 'a'.repeat(100), kind: 'SMALL', amountCents: 1, parts: [] })).not.toContain('name');
  });
  it('rejects amountCents 501', () => {
    expect(errorsFor({ name: 'n', kind: 'SMALL', amountCents: 501, parts: [] })).toContain('amountCents');
  });
});
