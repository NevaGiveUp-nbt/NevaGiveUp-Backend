import { Transform } from "class-transformer";
import { IsDefined, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";

export class CreateCoursePlaylistDto {
    @Transform(({ obj, key }) => {
        const raw: unknown = obj[key];
        return typeof raw === 'string' ? raw.trim() : raw;
    })
    @IsString({ message: 'Tiêu đề danh sách phát phải là chuỗi' })
    @IsNotEmpty({ message: 'Tiêu đề danh sách phát không được để trống' })
    @MinLength(1, { message: 'Tiêu đề danh sách phát phải có ít nhất 1 ký tự' })
    @MaxLength(100, { message: 'Tiêu đề danh sách phát không được vượt quá 100 ký tự' })
    @IsDefined({ message: 'Vui lòng nhập tiêu đề danh sách phát' })
    title!: string


    @Transform(({ obj, key }) => {
        const raw: unknown = obj[key];
        return typeof raw === 'string' ? raw.trim() || null : raw;
    })
    @IsOptional()
    @IsString({ message: 'Mô tả phải là chuỗi' })
    @MinLength(1, { message: 'Mô tả phải có ít nhất 1 ký tự' })
    @MaxLength(500, { message: 'Mô tả phải có tối đa 500 ký tự' })
    description?: string;

    @IsString({ message: 'Ảnh đại diện phải là chuỗi' })
    @IsOptional()
    thumbnail?: string | null;

    @IsString()
    @IsOptional()
    thumbnailPublicId?: string | null;

    //phục vụ việc bấm tạo danh sách phát khi bấm ... trên khóa học
    @IsOptional()
    @IsUUID('all', { message: 'Mã khóa học không hợp lệ' })
    initialCourseId?: string;
}
