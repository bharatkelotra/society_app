import { Module } from '@nestjs/common';
import { LoanSettingsService } from './loan-settings.service';
import { LoansController } from './loans.controller';
import { LoansService } from './loans.service';

@Module({
  controllers: [LoansController],
  providers: [LoansService, LoanSettingsService],
  exports: [LoansService, LoanSettingsService],
})
export class LoansModule {}
