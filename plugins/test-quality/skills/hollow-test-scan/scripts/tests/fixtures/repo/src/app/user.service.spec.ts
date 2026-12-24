import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { UserService } from './user.service';

describe('UserService (vitest)', () => {
  const api = { get: vi.fn() };
  let service: UserService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    service = new UserService(api, null);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('vitest echo', () => {
    const user = { id: 'u1', name: 'Ann' };
    vi.mocked(api.get).mockReturnValue(of(user));
    let out: unknown;
    service.load('u1').subscribe((u: unknown) => (out = u));
    expect(out).toBe(user);
  });

  it('decoy: http request is asserted', () => {
    service.fetch('u1').subscribe();
    const req = httpMock.expectOne('/api/users/u1');
    req.flush({ id: 'u1' });
    expect(req.request.method).toBe('GET');
  });

  it('vitest weak', () => {
    expect(service).toBeTruthy();
  });
});
