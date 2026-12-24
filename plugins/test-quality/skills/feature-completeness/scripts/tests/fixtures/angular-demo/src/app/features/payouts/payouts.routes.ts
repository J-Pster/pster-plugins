import { Routes } from '@angular/router';
import { authGuard } from '../../core/guards/auth.guard';
import { permissionGuard } from '../../core/guards/permission.guard';

export const PAYOUT_ROUTES: Routes = [
  {
    path: 'payouts',
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'payouts.view' },
    loadComponent: () => import('./payouts.component').then((m) => m.PayoutsComponent),
  },
];
