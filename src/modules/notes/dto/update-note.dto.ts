import { PartialType } from '@nestjs/mapped-types';
import { CreateNoteDto } from './create-note.dto';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { NOTE_CONTENT_MAX_LENGTH } from '../notes.constants';

export class UpdateNoteDto {
    @IsString({ message: "Nội dung ghi chú phải là một chuỗi" })
    @IsNotEmpty({ message: "Nội dung ghi chú không được để trống" })
    @MaxLength(NOTE_CONTENT_MAX_LENGTH, { message: `Nội dung ghi chú không được vượt quá ${NOTE_CONTENT_MAX_LENGTH} từ` })
    content!: string;
}
