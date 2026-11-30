import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from "class-validator";
import { NOTE_CONTENT_MAX_LENGTH } from "../notes.constants";

export class CreateNoteDto {
    @IsString({ message: 'Nội dung ghi chú phải là chuỗi' })
    @IsNotEmpty({ message: 'Nội dung ghi chú không được để trống' })
    @MaxLength(NOTE_CONTENT_MAX_LENGTH, {
        message: `Nội dung ghi chú tối đa ${NOTE_CONTENT_MAX_LENGTH} ký tự`,
    })
    content!: string;

    // Không truyền (hoặc null) → ghi chú cấp khóa học
    @IsOptional()
    @IsInt({ message: 'lessonId phải là số nguyên' })
    @Min(1, { message: 'lessonId không hợp lệ' })
    lessonId?: number | null;

    // Giây, chỉ hợp lệ khi có lessonId
    @IsOptional()
    @IsInt({ message: 'Mốc thời gian phải là số nguyên (giây)' })
    @Min(0, { message: 'Mốc thời gian không được âm' })
    videoTimestamp?: number | null;
}
