import { Module } from '@nestjs/common';
import { CollectionsModule } from '../collections/collections.module';
import { LoanDuesService } from './loan-dues.service';
import { LoanPaymentsController } from './loan-payments.controller';
import { LoanPaymentsService } from './loan-payments.service';
import { LoanSettingsService } from './loan-settings.service';
import { LoansController } from './loans.controller';
import { LoansService } from './loans.service';

@Module({
  imports: [CollectionsModule],
  controllers: [LoansController, LoanPaymentsController],
  providers: [LoansService, LoanSettingsService, LoanDuesService, LoanPaymentsService],
  exports: [LoansService, LoanSettingsService, LoanDuesService],
})
export class LoansModule {}
