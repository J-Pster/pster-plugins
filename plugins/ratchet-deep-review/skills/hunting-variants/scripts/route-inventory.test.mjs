import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { main, noAuthz, parseController, peerGaps } from './route-inventory.mjs';

const CONTROLLER = `import { Controller, Get, Post, Delete, Param, Body, UseGuards } from '@nestjs/common';

@ApiTags('widgets')
@UseGuards(JwtAuthGuard)
@Controller('widgets')
export class WidgetsController {
  constructor(
    private readonly service: WidgetsService,
    @InjectRepository(Widget)
    private readonly repo: Repository<Widget>,
  ) {}

  @Get(':id')
  @RequirePermission('widgets.read')
  @ApiResponse({
    status: 200,
    description: 'ok (not a method call)',
  })
  async findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  @RequirePermission('widgets.write')
  create(@Body() dto: CreateWidgetDto) {
    return this.service.create(dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.service.remove(id);
  }

  @Public()
  @Get('health/ping')
  ping() {
    return 'pong';
  }
}
`;

test('parses routes, paths, method and class decorators', () => {
  const routes = parseController(CONTROLLER, 'widgets.controller.ts');
  assert.deepEqual(
    routes.map((r) => `${r.verb} ${r.path} ${r.handler}`),
    ['GET /widgets/:id findOne', 'POST /widgets create', 'DELETE /widgets/:id remove', 'GET /widgets/health/ping ping'],
  );
  assert.deepEqual(routes[0].method_decorators, ['RequirePermission', 'ApiResponse']);
  assert.deepEqual(routes[0].class_decorators, ['ApiTags', 'UseGuards', 'Controller']);
});

test('peer diff flags the route missing the permission its peers have', () => {
  const gaps = peerGaps(parseController(CONTROLLER, 'w.ts'), 3);
  const flagged = gaps.map((g) => `${g.handler} ${g.missing}`);
  assert.ok(flagged.includes('WidgetsController.remove RequirePermission'));
  assert.ok(!flagged.some((f) => f.includes('ApiResponse')));
});

test('no-authz lists routes without any named authz decorator, ignoring public ones', () => {
  const routes = parseController(CONTROLLER, 'w.ts');
  assert.deepEqual(noAuthz(routes, ['RequirePermission'], ['Public']).map((r) => r.handler), ['WidgetsController.remove']);
  assert.deepEqual(noAuthz(routes, [], ['Public']), []);
});

test('main fails when it sees zero routes and reports on a real tree', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ri-'));
  assert.equal(main([`--root=${dir}`]).code, 1);
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(path.join(dir, 'src', 'w.controller.ts'), CONTROLLER);
  const out = JSON.parse(main([`--root=${dir}`, '--authz=RequirePermission', '--json']).out);
  assert.equal(out.routes, 4);
  assert.equal(out.public.length, 1);
  assert.equal(out.no_authz.length, 1);
  assert.match(main(['--help']).out, /Usage/);
  assert.throws(() => main(['--bogus']), /bad option/);
});
