import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsDefined, IsUUID } from "class-validator";

//DTO sử dụng sau khi đăng nhập để đồng bộ giỏ hàng Guest lên tài khoản
export class MergeCartDto {
    @IsDefined({
        message: 'Vui lòng cung cấp danh sách khóa học',
    })
    @IsArray({
        message: 'Danh sách khóa học phải là một mảng',
    })
    @ArrayNotEmpty({
        message: 'Danh sách khóa học cần đồng bộ không được rỗng',
    })
    @ArrayMaxSize(100, {
        message: 'Mỗi yêu cầu chỉ được chứa tối đa 100 khóa học',
    })
    @ArrayUnique({
        message: 'Danh sách khóa học bị trùng',
    })
    @IsUUID('4', {
        each: true,
        message: 'Danh sách chứa mã khóa học không hợp lệ',
    })
    courseIds!: string[];
}