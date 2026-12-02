import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersController } from '../users/users.controller';
import { UsersService } from '../users/users.service';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';

@Module({
  imports: [AuthModule],
  controllers: [MembersController, UsersController],
  providers: [MembersService, UsersService],
  exports: [MembersService],
})
export class MembersModule {}
