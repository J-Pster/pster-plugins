import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('bank_accounts')
export class BankAccount {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() organizationId: string;
  @Column({ name: 'account_ciphertext' }) accountCiphertext: Buffer;
  @Column() last4: string;
}
