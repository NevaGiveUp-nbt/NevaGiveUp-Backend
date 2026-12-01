import { ArrayNotEmpty, IsArray, IsDefined, IsUUID } from "class-validator";


export class AddCoursePlaylistDto {
    @IsDefined({ message: 'Vui lòng chọn khóa học' })
    @IsArray({ message: 'courseIds phải là một mảng' })
    @ArrayNotEmpty({ message: 'Vui lòng chọn ít nhất một khóa học' })
    @IsUUID('all', { each: true, message: 'Mã khóa học không hợp lệ' })
    courseIds!: string[];
}