import { Module } from '@nestjs/common';
import { MembersModule } from '../members/members.module';
import { PaymentsController } from '../payments/payments.controller';
import { PaymentsService } from '../payments/payments.service';
import { UploadsController } from '../uploads/uploads.controller';
import { UploadsService } from '../uploads/uploads.service';
import { CollectionSettingsService } from './collection-settings.service';
import { CollectionsController } from './collections.controller';
import { CollectionsService } from './collections.service';

@Module({
  imports: [MembersModule],
  controllers: [CollectionsController, PaymentsController, UploadsController],
  providers: [CollectionsService, CollectionSettingsService, PaymentsService, UploadsService],
  exports: [CollectionsService, CollectionSettingsService, UploadsService],
})
export class CollectionsModule {}
