import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export enum CoursePlaylistSortBy {
  CreatedAt = 'createdAt',
  UpdatedAt = 'updatedAt',
}

export class CoursePlaylistPaginationDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 10;
}

export class QueryCoursePlaylistDto extends CoursePlaylistPaginationDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';

  @IsEnum(CoursePlaylistSortBy)
  sortBy = CoursePlaylistSortBy.UpdatedAt;
}