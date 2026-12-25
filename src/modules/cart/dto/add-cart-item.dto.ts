import { IsDefined, IsUUID } from "class-validator";
//DTO này dành cho người dùng đã đăng nhập thêm một khóa học vào giỏ
export class AddCartItemDto {
    @IsDefined({message:"Vui lòng cung cấp mã khóa học"})
    @IsUUID('4',{message:"Mã khóa học không hợp lệ"})
    courseId!: string;
}