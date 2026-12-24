import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { WidgetStatus } from './enums/widget-status.enum';

@Entity('widgets')
export class Widget {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() organizationId: string;
  @Column() name: string;
  @Column() status: WidgetStatus;
  @Column({ nullable: true }) stripeRefundId: string | null;
}
