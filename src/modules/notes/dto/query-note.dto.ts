import { IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { EnrollmentStatus } from '@prisma/client';
import { NOTE_DEFAULT_LIMIT, NOTE_MAX_LIMIT } from '../notes.constants';
export class QueryNoteDto {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number = 1;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(NOTE_MAX_LIMIT)
    limit?: number = NOTE_DEFAULT_LIMIT;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    lessonId?: number;

    // course  → chỉ ghi chú cấp khóa học (lessonId = null)
    // lessons → chỉ ghi chú theo bài, xếp theo chương → bài → mốc video
    //bị bỏ qua khi truyền lessonId
    @IsOptional()
    @IsIn(['course', 'lessons'], { message: 'scope phải là course hoặc lessons' })
    scope?: 'course' | 'lessons';
}
