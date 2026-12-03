import { Global, Module } from '@nestjs/common';
import { CollectionsModule } from '../collections/collections.module';
import { BalanceService } from './balance.service';
import { ExpensesService } from './expenses.service';
import { LedgerAdminController } from './ledger-admin.controller';
import { LedgerEntriesService } from './ledger-entries.service';
import { LedgerService } from './ledger.service';
import { OpeningBalanceController } from './opening-balance.controller';
import { OpeningBalanceService } from './opening-balance.service';
import { SnapshotsService } from './snapshots.service';

@Global()
@Module({
  imports: [CollectionsModule],
  controllers: [OpeningBalanceController, LedgerAdminController],
  providers: [LedgerService, OpeningBalanceService, BalanceService, ExpensesService, LedgerEntriesService, SnapshotsService],
  exports: [LedgerService, OpeningBalanceService, BalanceService],
})
export class LedgerModule {}
