import { Component, inject, input, output } from '@angular/core';
import { FormBuilder, Validators } from '@angular/forms';
import { PayoutsService } from './payouts.service';
import { routingChecksumValidator } from './routing.validator';

@Component({ selector: 'app-payouts', templateUrl: './payouts.component.html' })
export class PayoutsComponent {
  private readonly fb = inject(FormBuilder);
  private readonly payouts = inject(PayoutsService);
  readonly orgId = input.required<string>();
  readonly created = output<string>();
  readonly form = this.fb.group({
    memo: ['', [Validators.required, Validators.maxLength(140)]],
    amount: [0, [Validators.required, Validators.min(1), Validators.max(10000)]],
    routing: ['', [Validators.pattern(/^\d{9}$/), routingChecksumValidator]],
  });
}
