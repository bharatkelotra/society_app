import { Global, Module } from '@nestjs/common';
import { LedgerService } from './ledger.service';
import { OpeningBalanceController } from './opening-balance.controller';
import { OpeningBalanceService } from './opening-balance.service';

@Global()
@Module({
  controllers: [OpeningBalanceController],
  providers: [LedgerService, OpeningBalanceService],
  exports: [LedgerService, OpeningBalanceService],
})
export class LedgerModule {}
