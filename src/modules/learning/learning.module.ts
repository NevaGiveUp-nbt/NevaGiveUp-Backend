import { Module } from '@nestjs/common';
import { LearningController } from './learning.controller';
import { LearningService } from './learning.service';
import { PrismaModule } from '@/prisma/prisma.module';
import { LessonsModule } from '@/modules/lessons/lessons.module';
import { StorageModule } from '@/storage/storage.module';
import { AuthorizationModule } from '@/authorization/authorization.module';
import { CoursePlaylistsController } from './course-playlists/course-playlists.controller';
import { CoursePlaylistsService } from './course-playlists/course-playlists.service';
import { CleanupModule } from '@/cleanup/cleanup.module';

@Module({
  imports: [PrismaModule, LessonsModule, StorageModule, AuthorizationModule, CleanupModule],
  controllers: [LearningController, CoursePlaylistsController],
  providers: [LearningService, CoursePlaylistsService],
})
export class LearningModule { }
