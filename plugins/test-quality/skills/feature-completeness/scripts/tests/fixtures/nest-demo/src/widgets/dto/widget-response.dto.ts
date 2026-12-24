export class WidgetResponseDto {
  id: string;
  name: string;
  accountNumber: string; // secret in a response DTO: must be masked or absent
}

export class BankAccountViewDto {
  id: string;
  accountCiphertext: string; // registered encrypted column in a DTO
}
