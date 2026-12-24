import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { WidgetKind } from '../../database/entities/enums/widget-kind.enum';
import { IsSafeName } from './is-safe-name.validator';

export class WidgetPartDto {
  @IsString() label: string;
}

export class CreateWidgetDto {
  @IsString() @MaxLength(100) @IsSafeName() name: string;
  @IsEnum(WidgetKind) kind: WidgetKind;
  @IsInt() @Min(1) @Max(500) amountCents: number;
  @IsOptional() @IsString() note?: string;
  @ValidateNested({ each: true }) parts: WidgetPartDto[];
}
