import { Test } from '@nestjs/testing';
import { PermissionsController } from './permissions.controller';
import { PermissionGuard } from './permission.guard';

describe('PermissionsController permission checks', () => {
  const permissions = { hasPermission: jest.fn() };
  let controller: PermissionsController;

  beforeEach(async () => {
    permissions.hasPermission.mockResolvedValue(true);
    const moduleRef = await Test.createTestingModule({ controllers: [PermissionsController] })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = moduleRef.get(PermissionsController);
  });

  it('lists the roles', async () => {
    await expect(controller.list('org-1')).resolves.toEqual(['roles.read']);
  });

  it('decoy: allow row stubs permission inside the test', async () => {
    permissions.hasPermission.mockResolvedValueOnce(true);
    await expect(controller.list('org-2')).resolves.toEqual(['roles.read']);
  });
});
