import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateCoursePlaylistDto } from './create-course-playlist.dto';

export class UpdateCoursePlaylistDto extends PartialType(OmitType(CreateCoursePlaylistDto, ['initialCourseId'] as const), { skipNullProperties: false },) { }
