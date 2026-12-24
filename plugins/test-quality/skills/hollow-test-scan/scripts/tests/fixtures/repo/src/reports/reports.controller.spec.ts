import { Test } from '@nestjs/testing';
import { ReportsController } from './reports.controller';
import { JwtGuard } from './jwt.guard';

describe('ReportsController', () => {
  let controller: ReportsController;
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [ReportsController] })
      .overrideGuard(JwtGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = moduleRef.get(ReportsController);
  });

  it('decoy: override outside a security spec is not flagged', () => {
    expect(controller.monthly()).toEqual({ month: 'Jan', count: 3 });
  });
});
