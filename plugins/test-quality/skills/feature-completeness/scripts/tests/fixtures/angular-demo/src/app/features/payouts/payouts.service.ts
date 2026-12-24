import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';

@Injectable({ providedIn: 'root' })
export class PayoutsService {
  private readonly http = inject(HttpClient);
  list(orgId: string) {
    return this.http.get<unknown[]>(`/api/orgs/${orgId}/payouts`);
  }
  create(orgId: string, body: { amount: number; memo: string }) {
    return this.http.post(`/api/orgs/${orgId}/payouts`, body);
  }
}
