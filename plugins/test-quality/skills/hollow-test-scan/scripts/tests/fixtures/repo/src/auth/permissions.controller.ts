export class PermissionsController {
  constructor(private readonly permissions: any) {}
  async list(orgId: string) {
    const ok = await this.permissions.hasPermission(orgId, 'roles.read');
    if (!ok) throw new Error('Forbidden');
    return ['roles.read'];
  }
}
